import { applyLineRules, fragment, linePolicyBreak, preferredBreak, textMap } from "./text.js"
import { buildTableGrid, inferredColumns, replaceGridRows } from "./table-grid.js"
import { cloneTableFragment } from "./table-fragment.js"
import { isLayoutElement, type LayoutElement } from "./layout-element.js"
import { forcedBreak } from "./source.js"
import type { PageWriter } from "./page-writer.js"
import type { ContentFlow } from "./extensions.js"

export const customContentFlow = (source: LayoutElement, writer: PageWriter): ContentFlow | undefined =>
  writer.extensions.hasContentFlowHooks ? writer.extensions.createContentFlow({
    source, get available() { return writer.pageContent.getBoundingClientRect() },
    createFlow(element) {
      const flow = contentFlow(element, writer)
      return { length: flow.map.boundaries.length - 1,
        slice: (start, end) => flow.slice(flow.map.boundaries[start]!, flow.map.boundaries[end]!) }
    }
  }) : undefined

/** A claimed flow shares the normal writer's reservations, rollback, and oversize policy. */
export function* customFlowPaginationSteps(
  source: LayoutElement, flow: ContentFlow, writer: PageWriter, path: ReadonlyArray<HTMLElement>
): Generator<void, boolean, void> {
  let start = 0
  while (start < flow.length) {
    let low = start + 1, high = flow.length, end = start
    while (low <= high) {
      const middle = Math.floor((low + high) / 2)
      if (writer.canFit(source, flow.slice(start, middle), path)) { end = middle; low = middle + 1 }
      else high = middle - 1
      yield
    }
    if (end === start) {
      if (writer.items > 0) { writer.nextPage(); yield; continue }
      writer.forcePlace(source, flow.slice(start, flow.length), path)
      return true
    }
    const piece = flow.slice(start, end)
    if (!writer.tryPlace(source, piece, path)) writer.forcePlace(source, piece, path)
    start = end
    if (start < flow.length) writer.nextPage()
    yield
  }
  return true
}

/** Columns and table cells share text slices with atomic objects and table rows. */
export const contentFlow = (element: LayoutElement, writer: PageWriter) => {
  const styleOf = (node: Element) => isLayoutElement(node) ? writer.styleOf(node) : getComputedStyle(node)
  const atomicRoot = !(element instanceof HTMLElement) || element.matches("img,canvas,video,iframe")
  const source = atomicRoot ? document.createElement("div") : element.cloneNode(true) as HTMLElement
  if (atomicRoot) {
    const style = getComputedStyle(element)
    // Consumed media keeps its place in the parallel row without repeating its pixels.
    for (const name of ["order", "margin-left", "margin-right", "align-self", "justify-self"]) {
      source.style.setProperty(name, style.getPropertyValue(name), "important")
    }
    source.append(element.cloneNode(true))
  }
  const originalText = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  const clonedText = document.createTreeWalker(source, NodeFilter.SHOW_TEXT)
  const originals = new Map<Node, Text>()
  let text: Node | null
  while ((text = clonedText.nextNode())) originals.set(text, originalText.nextNode() as Text)
  const originalElements = atomicRoot ? [element, ...element.querySelectorAll("*")] : [...element.querySelectorAll("*")]
  const originalsByElement = new Map<Element, Element>([[source, element]])
  const objects: Array<(placeholder: HTMLElement, start: number, end: number) => Element> = []
  const placeholders: HTMLElement[] = []
  for (const [index, node] of [...source.querySelectorAll("*")].entries()) {
    if (!source.contains(node)) continue
    const original = originalElements[index]!, style = styleOf(original)
    originalsByElement.set(node, original)
    const custom = isLayoutElement(original) ? customContentFlow(original, writer) : undefined
    const atomic = node.matches("img, svg, canvas, video, iframe") ||
      (!node.childNodes.length && !["inline", "contents", "none"].includes(style.display)) ||
      ["avoid", "avoid-page"].includes(style.breakInside) ||
      ["flex", "inline-flex", "grid", "inline-grid"].includes(style.display)
    if (!custom && !atomic && !(node instanceof HTMLTableElement)) continue
    const placeholder = document.createElement("span")
    placeholders.push(placeholder)
    placeholder.dataset.h2pCellObject = String(objects.length)
    const grid = !atomic && node instanceof HTMLTableElement ? buildTableGrid(node) : undefined
    if (custom) {
      placeholder.textContent = "\uFFFC".repeat(custom.length)
      objects.push((_, start, end) => custom.slice(start, end))
    } else if (node instanceof HTMLTableElement && grid?.rows.length) {
      const columns = inferredColumns(original as HTMLTableElement)
      if (columns) node.prepend(columns)
      if (node.caption && original.isConnected) node.caption.style.captionSide = getComputedStyle((original as HTMLTableElement).caption!).captionSide
      // ponytail: nested rows are atomic units; an over-height inner row uses the configured oversize policy.
      grid.rows.forEach((_, index) => {
        const row = document.createElement("span")
        row.dataset.h2pCellRow = String(index)
        row.textContent = "\uFFFC"
        placeholder.append(row)
      })
      objects.push((piece) => {
        const rows = [...piece.children].map((row) => Number((row as HTMLElement).dataset.h2pCellRow))
        const start = rows[0]!, end = rows.at(-1)! + 1
        const table = cloneTableFragment(node, start === 0, end === grid.rows.length)
        replaceGridRows(table, grid, start, end)
        return table
      })
    } else {
      placeholder.textContent = "\uFFFC"
      objects.push(() => node.cloneNode(true) as Element)
    }
    originalsByElement.set(placeholder, original)
    node.replaceWith(placeholder)
  }
  const encoded = textMap(source)
  // Line-footnote geometry still comes from the connected source, not placeholder clones.
  const map = { ...encoded, nodes: encoded.nodes.map(entry => ({ ...entry, node: originals.get(entry.node) ?? entry.node })) }
  const ranges = new Map<Element, { start: number; end: number }>()
  let offset = 0
  const visit = (node: Node) => {
    const start = offset
    if (node instanceof Text) offset += node.data.length
    else node.childNodes.forEach(visit)
    if (node instanceof Element) ranges.set(node, { start, end: offset })
  }
  visit(source)
  const kept: { start: number; end: number; next: number }[] = []
  for (const parent of [source, ...source.querySelectorAll("*")]) {
    const children = [...parent.children].filter(node => {
      const original = originalsByElement.get(node)
      return original && !(original.hasAttribute("data-h2p-anonymous-text") && !original.textContent?.trim()) &&
        !["none", "inline", "contents"].includes(styleOf(original).display)
    })
    for (let index = 1; index < children.length; index++) {
      const before = children[index - 1]!, after = children[index]!
      const previousStyle = styleOf(originalsByElement.get(before)!)
      const nextStyle = styleOf(originalsByElement.get(after)!)
      if (forcedBreak(previousStyle.breakAfter) || forcedBreak(nextStyle.breakBefore) ||
        ![previousStyle.breakAfter, nextStyle.breakBefore].some(value => ["avoid", "avoid-page"].includes(value))) continue
      const previous = ranges.get(before)!, next = ranges.get(after)!
      kept.push({ ...previous, next: next.start })
    }
  }
  const flow = {
    source,
    map,
    *breakAt(startIndex: number, endIndex: number): Generator<void, number, void> {
      if (element instanceof HTMLElement && endIndex < map.boundaries.length - 1) {
        endIndex = yield* applyLineRules(element, map, startIndex, preferredBreak(map, startIndex, endIndex),
          writer, writer.styleOf(element), flow.slice)
      }
      endIndex = linePolicyBreak(source, map, startIndex, endIndex, writer)
      return flow.avoidBreak(startIndex, endIndex, writer.items === 0)
    },
    avoidBreak(startIndex: number, endIndex: number, emptyPage: boolean) {
      const start = map.boundaries[startIndex]!
      let end = map.boundaries[endIndex]!
      // Walk backwards through keep chains; an over-height group may relax on an empty page.
      let previous: number
      do {
        previous = end
        for (const boundary of kept) {
          if (boundary.start >= start && boundary.start < end && boundary.end <= end && end <= boundary.next &&
            (!emptyPage || boundary.start > start)) end = boundary.start
        }
      } while (end < previous)
      while (map.boundaries[endIndex]! > end) endIndex--
      return endIndex
    },
    slice(start: number, end: number) {
      const piece = fragment(source, map, start, end)
      if (start === end && map.total > 0) piece.removeAttribute("id")
      piece.querySelectorAll<HTMLElement>("[data-h2p-cell-object]").forEach((placeholder) => {
        const index = Number(placeholder.dataset.h2pCellObject)
        const range = ranges.get(placeholders[index]!)!
        placeholder.replaceWith(objects[index]!(placeholder, Math.max(0, start - range.start),
          Math.min(range.end, end) - range.start))
      })
      return atomicRoot ? piece.firstElementChild as LayoutElement ?? piece : piece
    }
  }
  return flow
}
