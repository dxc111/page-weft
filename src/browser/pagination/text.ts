// TypeScript source; bundled for the browser runtime.
import type { PaginationMetrics } from "./metrics.js"
import type { PageWriter } from "./page-writer.js"
import { decorateListContainer } from "./list.js"
import type { LayoutElement } from "./layout-element.js"

type TextEntry = Readonly<{ node: Text; start: number; end: number }>
type TextMap = Readonly<{
  nodes: ReadonlyArray<TextEntry>
  total: number
  text: string
  boundaries: ReadonlyArray<number>
}>
type LineRules = Readonly<{ orphans?: string; widows?: string }>

export const textMap = (root: HTMLElement): TextMap => {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const nodes: TextEntry[] = []
  let total = 0
  let node: Node | null
  while ((node = walker.nextNode())) {
    if (!(node instanceof Text)) continue
    const start = total
    total += node.data.length
    nodes.push({ node, start, end: total })
  }
  const text = root.textContent ?? ""
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" })
  const boundaries = [0, ...[...segmenter.segment(text)].map(({ index }) => index), text.length]
    .filter((offset, index, values) => index === 0 || offset !== values[index - 1])
  return { nodes, total, text, boundaries }
}

const positionAt = (map: TextMap, offset: number) => {
  const entry = map.nodes.find(({ end }) => offset <= end) ?? map.nodes.at(-1)
  if (!entry) return { node: mapRootFallback(map), offset: 0 }
  return { node: entry.node, offset: Math.max(0, Math.min(entry.node.data.length, offset - entry.start)) }
}

const mapRootFallback = (map: TextMap) => map.nodes[0]?.node ?? document.createTextNode("")

const cloneSlice = (
  source: Node,
  start: number,
  end: number,
  cursor: { offset: number }
): Node | null => {
  if (source instanceof Text) {
    const nodeStart = cursor.offset
    const nodeEnd = nodeStart + source.data.length
    cursor.offset = nodeEnd
    const from = Math.max(start, nodeStart) - nodeStart
    const to = Math.min(end, nodeEnd) - nodeStart
    return from < to ? document.createTextNode(source.data.slice(from, to)) : null
  }
  if (!(source instanceof Element)) return null

  const elementStart = cursor.offset
  const clone = source.cloneNode(false) as Element
  let firstChild: Element | undefined
  for (const child of source.childNodes) {
    const piece = cloneSlice(child, start, end, cursor)
    if (piece) {
      clone.append(piece)
      if (child instanceof Element && (source.tagName !== "OL" || child.tagName === "LI")) firstChild ??= child
    }
  }
  if (source instanceof HTMLElement && clone instanceof HTMLElement) {
    decorateListContainer(source, clone, firstChild ?? source, start > elementStart)
  }
  if (start > elementStart) clone.removeAttribute("id")
  if (clone.childNodes.length > 0) return clone
  const isLeafInsideSlice = source.childNodes.length === 0 && elementStart >= start && elementStart < end
  return isLeafInsideSlice ? clone : null
}

export const fragment = (source: HTMLElement, map: TextMap, start: number, end: number) => {
  const shell = source.cloneNode(false) as HTMLElement
  if (start > 0) shell.removeAttribute("id")
  shell.dataset.h2pFragment = start === 0 ? (end === map.total ? "only" : "first") : (end === map.total ? "last" : "middle")
  const cursor = { offset: 0 }
  let firstChild: Element | undefined
  for (const child of source.childNodes) {
    const piece = cloneSlice(child, start, end, cursor)
    if (piece) {
      shell.append(piece)
      if (child instanceof Element && (source.tagName !== "OL" || child.tagName === "LI")) firstChild ??= child
    }
  }
  decorateListContainer(source, shell, firstChild ?? source, start > 0)
  return shell
}

const boundaryAtOrBefore = (boundaries: ReadonlyArray<number>, offset: number) => {
  let low = 0
  let high = boundaries.length - 1
  let best = 0
  while (low <= high) {
    const middle = Math.floor((low + high) / 2)
    if (boundaries[middle]! <= offset) {
      best = middle
      low = middle + 1
    } else high = middle - 1
  }
  return best
}

export const preferredBreak = (map: TextMap, startIndex: number, endIndex: number) => {
  const start = map.boundaries[startIndex]!
  const end = map.boundaries[endIndex]!
  // CJK text can wrap between characters. A sentence boundary may be several
  // lines earlier; only retreat when the break would cut through a word.
  const segmenter = new Intl.Segmenter(undefined, { granularity: "word" })
  const word = segmenter.segment(map.text).containing(end)
  if (!word?.isWordLike || word.index <= start || word.index === end ||
    /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(word.segment)) return endIndex
  return word.index >= start + Math.floor((end - start) * 0.72)
    ? boundaryAtOrBefore(map.boundaries, word.index) : endIndex
}

const lineCount = (
  source: HTMLElement,
  map: TextMap,
  startIndex: number,
  endIndex: number,
  writer: PageWriter,
  nextPage = false,
  slice: (start: number, end: number) => LayoutElement = (start, end) => fragment(source, map, start, end)
) => {
  const piece = slice(map.boundaries[startIndex]!, map.boundaries[endIndex]!)
  const width = writer.source.style.getPropertyValue("width")
  const priority = writer.source.style.getPropertyPriority("width")
  // A source range keeps its old line positions. The same suffix can occupy fewer
  // lines when it starts at the next page's left edge (or on a wider named page).
  source.replaceWith(piece)
  try {
    writer.source.style.setProperty("width", `${writer.bodyWidthFor(piece, nextPage)}mm`, "important")
    const range = document.createRange()
    range.selectNodeContents(piece)
    const rects = [...range.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0)
    writer.metrics.geometryReads += rects.length
    return rects.reduce((lines, rect) => {
      if (lines.some((top) => Math.abs(top - rect.top) < 0.75)) return lines
      lines.push(rect.top)
      return lines
    }, [] as number[]).length
  } finally {
    piece.replaceWith(source)
    writer.source.style.setProperty("width", width, priority)
  }
}

const lineTopAt = (map: TextMap, index: number, metrics: PaginationMetrics) => {
  if (index >= map.boundaries.length - 1) return undefined
  const range = document.createRange()
  const from = positionAt(map, map.boundaries[index]!)
  const to = positionAt(map, map.boundaries[index + 1]!)
  range.setStart(from.node, from.offset)
  range.setEnd(to.node, to.offset)
  const rect = [...range.getClientRects()].find((candidate) => candidate.width > 0 && candidate.height > 0)
  metrics.geometryReads += 1
  return rect?.top
}

export const linePolicyBreak = (
  source: HTMLElement,
  map: TextMap,
  startIndex: number,
  endIndex: number,
  writer: PageWriter
) => {
  for (const offset of writer.lineAttachmentOffsets(source)) {
    const callIndex = boundaryAtOrBefore(map.boundaries, offset)
    if (callIndex < endIndex || callIndex <= startIndex) continue
    const callTop = lineTopAt(map, callIndex, writer.metrics)
    if (callTop === undefined) continue
    let low = startIndex
    let high = callIndex
    let first = callIndex
    while (low <= high) {
      const middle = Math.floor((low + high) / 2)
      const top = lineTopAt(map, middle, writer.metrics)
      if (top !== undefined && top >= callTop - 0.75) {
        first = middle
        high = middle - 1
      } else low = middle + 1
    }
    if (first > startIndex && first <= endIndex) return first
  }
  return endIndex
}

export function* applyLineRules(
  source: HTMLElement,
  map: TextMap,
  startIndex: number,
  endIndex: number,
  writer: PageWriter,
  lineRules: LineRules,
  slice: (start: number, end: number) => LayoutElement = (start, end) => fragment(source, map, start, end)
): Generator<void, number, void> {
  if (endIndex === map.boundaries.length - 1) return endIndex
  const orphans = Math.max(1, Number.parseInt(lineRules.orphans ?? "", 10) || 2)
  const widows = Math.max(1, Number.parseInt(lineRules.widows ?? "", 10) || 2)
  const currentLines = lineCount(source, map, startIndex, endIndex, writer, false, slice)
  yield
  if (currentLines < orphans && writer.items > 0) {
    return startIndex
  }
  let remainingLines = lineCount(source, map, endIndex, map.boundaries.length - 1, writer, true, slice)
  yield
  let best = endIndex
  let keptLines = currentLines
  while (remainingLines < widows) {
    // Move a whole line, not just enough characters to manufacture a short extra
    // line on the next page. Preserve the paragraph's natural wrapping.
    keptLines -= 1
    if (keptLines < orphans && writer.items > 0) return startIndex
    if (keptLines < 1) return endIndex // Relax only when an empty page cannot satisfy both rules.
    let low = startIndex + 1
    let high = best - 1
    best = startIndex
    while (low <= high) {
      const middle = Math.floor((low + high) / 2)
      const lines = lineCount(source, map, startIndex, middle, writer, false, slice)
      yield
      if (lines <= keptLines) {
        best = middle
        low = middle + 1
      } else high = middle - 1
    }
    if (best <= startIndex) return writer.items > 0 ? startIndex : endIndex
    best = preferredBreak(map, startIndex, best)
    keptLines = lineCount(source, map, startIndex, best, writer, false, slice)
    yield
    if (keptLines < orphans && writer.items > 0) return startIndex
    remainingLines = lineCount(source, map, best, map.boundaries.length - 1, writer, true, slice)
    yield
  }
  return best
}

function* bestEndForPage(
  source: HTMLElement,
  map: TextMap,
  startIndex: number,
  writer: PageWriter,
  path: ReadonlyArray<HTMLElement>,
  lineRules: LineRules
): Generator<void, number, void> {
  let low = startIndex + 1
  let high = map.boundaries.length - 1
  let best = startIndex

  while (low <= high) {
    const middle = Math.floor((low + high) / 2)
    const candidate = fragment(source, map, map.boundaries[startIndex]!, map.boundaries[middle]!)
    if (writer.canFit(source, candidate, path)) {
      best = middle
      low = middle + 1
    } else {
      high = middle - 1
    }
    yield
  }

  // A complete remainder needs no break preference or widow adjustment.
  if (best === map.boundaries.length - 1) return best
  const preferred = preferredBreak(map, startIndex, best)
  if (!writer.annotations.enabled || writer.annotations.reserveEmptyColumn && !writer.request.annotations?.excludeEmptyColumnClassName) {
    const ruled = yield* applyLineRules(source, map, startIndex, preferred, writer, lineRules)
    return linePolicyBreak(source, map, startIndex, ruled, writer)
  }
  const candidate = fragment(source, map, map.boundaries[startIndex]!, map.boundaries[preferred]!)
  const trial = writer.startTrial(source, candidate, path)
  try {
    trial.fits() // Keep annotation continuations available while measuring next-page widows.
    const ruled = yield* applyLineRules(source, map, startIndex, preferred, writer, lineRules)
    return linePolicyBreak(source, map, startIndex, ruled, writer)
  } finally { trial.dispose() }
}

export const canSplitText = (element: HTMLElement) => {
  if (!element.textContent?.trim()) return false
  if (element.querySelector("img, svg, canvas, video, table, pre")) return false
  // A linear text fragment cannot preserve independent flex/grid items (for example TOC rows).
  return ![element, ...element.querySelectorAll("*")].some((node) =>
    ["flex", "inline-flex", "grid", "inline-grid"].includes(getComputedStyle(node).display))
}

/** The smallest paragraph lead must still satisfy its orphan constraint. */
export const textLead = (source: HTMLElement, writer: PageWriter) => {
  const map = textMap(source)
  const lines = Math.max(1, Number.parseInt(getComputedStyle(source).orphans, 10) || 2)
  let low = 1, high = map.boundaries.length - 1, end = 0
  while (low <= high) {
    const middle = Math.floor((low + high) / 2)
    if (lineCount(source, map, 0, middle, writer) <= lines) { end = middle; low = middle + 1 }
    else high = middle - 1
  }
  if (end < map.boundaries.length - 1) end = preferredBreak(map, 0, end)
  return fragment(source, map, 0, map.boundaries[end]!)
}

export function* textPaginationSteps(
  source: HTMLElement,
  writer: PageWriter,
  path: ReadonlyArray<HTMLElement> = [],
  lineRules: LineRules = {}
): Generator<void, boolean, void> {
  const map = textMap(source)
  if (map.total === 0) return false
  let startIndex = 0

  while (startIndex < map.boundaries.length - 1) {
    let endIndex = yield* bestEndForPage(source, map, startIndex, writer, path, lineRules)
    if (endIndex <= startIndex && writer.items > 0) {
      writer.nextPage()
      continue
    }
    if (endIndex <= startIndex) {
      // No grapheme fits an empty page (for example, a fixed-height text box).
      // Apply the oversize policy once, rather than scaling one character per page.
      const remaining = startIndex === 0 ? source.cloneNode(true) as HTMLElement
        : fragment(source, map, map.boundaries[startIndex]!, map.total)
      writer.forcePlace(source, remaining, path)
      yield
      return true
    }

    const piece = fragment(source, map, map.boundaries[startIndex]!, map.boundaries[endIndex]!)
    if (!writer.tryPlace(source, piece, path)) {
      writer.forcePlace(source, piece, path, source.tagName.toLowerCase())
    }
    yield
    startIndex = endIndex
    if (startIndex < map.boundaries.length - 1) writer.nextPage()
  }
  return true
}
