import type { PageWriter } from "./page-writer.js"
import { forcedBreak } from "./source.js"
import { contentFlow } from "./cell-flow.js"
import { isLayoutElement, type LayoutElement } from "./layout-element.js"

const epsilon = .75
const number = (value: string) => Number.parseFloat(value) || 0
const avoid = (value: string) => value === "avoid" || value === "avoid-page"

type Tracks = { sizes: number[]; positions: number[]; lines: Map<string, number> }
type Item = { source: LayoutElement; index: number; row: number; end: number; column: number; columnEnd: number; width: number; height: number }
type Row = { start: number; end: number; items: Item[] }
export type LayoutPlan = { source: HTMLElement; display: string; width: number; columns: string; tracks: Tracks; rows: Row[]; items: Map<number, Item> }
const fragmentPlans = new WeakMap<HTMLElement, LayoutPlan>()
const sameGroups = (before: LayoutPlan, after: LayoutPlan) => before === after || before.display === after.display &&
  before.rows.length === after.rows.length && before.rows.every((row, index) =>
    row.items.length === after.rows[index]!.items.length &&
    row.items.every((item, itemIndex) => item.source === after.rows[index]!.items[itemIndex]!.source))

const tracks = (value: string, gap: number, extent: number, alignment: string): Tracks | undefined => {
  if (!value || /subgrid|masonry|repeat\(|none/.test(value)) return
  const sizes: number[] = [], lines = new Map<string, number>()
  for (const token of value.matchAll(/\[([^\]]+)\]|([\d.]+)px/g)) {
    if (token[1]) token[1].split(/\s+/).forEach(name => lines.set(name, sizes.length))
    else sizes.push(Number(token[2]))
  }
  if (!sizes.length) return
  const free = Math.max(0, extent - sizes.reduce((sum, size) => sum + size, 0) - gap * (sizes.length - 1))
  let start = /^(end|flex-end|right)$/.test(alignment) ? free : alignment === "center" ? free / 2 : 0
  if (alignment === "space-between" && sizes.length > 1) gap += free / (sizes.length - 1)
  if (alignment === "space-around") { start = free / sizes.length / 2; gap += free / sizes.length }
  if (alignment === "space-evenly") { start = free / (sizes.length + 1); gap += start }
  const positions = sizes.map(size => { const position = start; start += size + gap; return position })
  return { sizes, positions, lines }
}

const line = (value: string, axis: Tracks, end: boolean) => {
  if (/^-?\d+$/.test(value)) {
    const index = Number(value)
    return index > 0 ? index - 1 : axis.sizes.length + 1 + index
  }
  return axis.lines.get(value) ?? axis.lines.get(`${value}-${end ? "end" : "start"}`)
}

const placement = (axis: Tracks, before: string, after: string, start: number, end: number, alignment: string) => {
  const declaredStart = line(before, axis, false), declaredEnd = line(after, axis, true)
  const span = Math.max(1, Number(/\bspan\s+(\d+)/.exec(before)?.[1] ?? /\bspan\s+(\d+)/.exec(after)?.[1] ?? 1))
  if (declaredStart !== undefined || declaredEnd !== undefined) {
    const from = declaredStart ?? declaredEnd! - span, to = declaredEnd ?? from + span
    return from >= 0 && to <= axis.sizes.length && from < to &&
      start >= axis.positions[from]! - epsilon && end <= axis.positions[to - 1]! + axis.sizes[to - 1]! + epsilon
      ? [from, to] as const : undefined
  }
  // ponytail: auto placement scans tracks (O(items * tracks)); index tracks for very large grids.
  let best: readonly [number, number] | undefined, distance = Infinity
  for (let from = 0; from + span <= axis.sizes.length; from++) {
    const to = from + span, first = axis.positions[from]!, last = axis.positions[to - 1]! + axis.sizes[to - 1]!
    if (start < first - epsilon || end > last + epsilon) continue
    const delta = alignment.includes("center") ? Math.abs((first + last - start - end) / 2)
      : /end|right/.test(alignment) ? Math.abs(last - end) : Math.abs(first - start)
    if (delta < distance) { distance = delta; best = [from, to] }
  }
  return best
}

/** Capture track membership before removing siblings changes intrinsic sizing or auto placement. */
export const layoutPlan = (source: HTMLElement): LayoutPlan | undefined => {
  const style = getComputedStyle(source), display = style.display
  if (!["grid", "flex"].includes(display) || style.writingMode !== "horizontal-tb" || style.transform !== "none") return
  if (["::before", "::after"].some(pseudo => {
    const generated = getComputedStyle(source, pseudo)
    return !["none", "normal", ""].includes(generated.content) && generated.display !== "none"
  })) return
  if (display === "flex" && style.flexDirection.startsWith("column") && style.flexWrap !== "nowrap") return
  const allChildren = [...source.children]
  const indices = new Map(allChildren.map((child, index) => [child, index]))
  const children = allChildren.filter(node => getComputedStyle(node).display !== "none")
  if (!children.every(isLayoutElement)) return
  if (!children.length || children.some(node => ["absolute", "fixed"].includes(getComputedStyle(node).position) || getComputedStyle(node).transform !== "none")) return
  const box = source.getBoundingClientRect()
  const left = box.left + number(style.borderLeftWidth) + number(style.paddingLeft)
  const top = box.top + number(style.borderTopWidth) + number(style.paddingTop)
  const width = box.width - number(style.borderLeftWidth) - number(style.borderRightWidth) - number(style.paddingLeft) - number(style.paddingRight)
  const height = box.height - number(style.borderTopWidth) - number(style.borderBottomWidth) - number(style.paddingTop) - number(style.paddingBottom)
  const gap = (value: string, extent: number) => value.endsWith("%") ? number(value) * extent / 100 : number(value)
  const columns = display === "grid" ? tracks(style.gridTemplateColumns, gap(style.columnGap, width), width, style.justifyContent) : undefined
  const rows = display === "grid" ? tracks(style.gridTemplateRows, gap(style.rowGap, height), height, style.alignContent) : undefined
  if (display === "grid" && (!columns || !rows)) return
  if (columns && columns.positions.at(-1)! + columns.sizes.at(-1)! > width + epsilon) return
  const items: Item[] = []
  for (const child of children) {
    const index = indices.get(child)!
    const rect = child.getBoundingClientRect(), css = getComputedStyle(child)
    let row = rect.top - number(css.marginTop) - top, end = rect.bottom + number(css.marginBottom) - top
    let column = 0, columnEnd = 1
    if (columns && rows) {
      const inlineStart = style.direction === "rtl" ? left + width - rect.right - number(css.marginRight) : rect.left - number(css.marginLeft) - left
      const inlineEnd = style.direction === "rtl" ? left + width - rect.left + number(css.marginLeft) : rect.right + number(css.marginRight) - left
      const c = placement(columns, css.gridColumnStart, css.gridColumnEnd, inlineStart, inlineEnd, css.justifySelf === "auto" ? style.justifyItems : css.justifySelf)
      const r = placement(rows, css.gridRowStart, css.gridRowEnd, row, end, css.alignSelf === "auto" ? style.alignItems : css.alignSelf)
      if (!c || !r) return
      ;[column, columnEnd] = c
      ;[row, end] = r
    }
    items.push({ source: child, index, row, end, column, columnEnd, width: rect.width, height: rect.height })
  }
  const groups: Row[] = []
  if (display === "flex" && style.flexDirection.startsWith("row")) {
    let previousEnd = -Infinity
    for (const item of [...items].sort((a, b) => number(getComputedStyle(a.source).order) - number(getComputedStyle(b.source).order) || a.index - b.index)) {
      const rect = item.source.getBoundingClientRect()
      const reversed = (style.flexDirection === "row-reverse") !== (style.direction === "rtl")
      const start = reversed ? -rect.right : rect.left, end = reversed ? -rect.left : rect.right
      const last = groups.at(-1)
      if (last && (style.flexWrap === "nowrap" || start >= previousEnd - epsilon)) {
        last.start = Math.min(last.start, item.row); last.end = Math.max(last.end, item.end); last.items.push(item)
      } else groups.push({ start: item.row, end: item.end, items: [item] })
      previousEnd = end
    }
    groups.sort((a, b) => a.start - b.start)
  } else for (const item of [...items].sort((a, b) => a.row - b.row || a.index - b.index)) {
    const last = groups.at(-1)
    if (last && item.row < last.end - epsilon) { last.end = Math.max(last.end, item.end); last.items.push(item) }
    else groups.push({ start: item.row, end: item.end, items: [item] })
  }
  return { source, display, width: box.width, columns: columns ? style.gridTemplateColumns : "", tracks: rows ?? { sizes: [], positions: [], lines: new Map() }, rows: groups,
    items: new Map(items.map(item => [item.index, item])) }
}

const shellFor = (plan: LayoutPlan, first: boolean) => {
  const shell = plan.source.cloneNode(false) as HTMLElement
  fragmentPlans.set(shell, plan)
  shell.dataset.h2pContainerFragment = first ? "start" : "continuation"
  shell.dataset.h2pDecoration = getComputedStyle(plan.source).boxDecorationBreak
  shell.dataset.h2pLayout = plan.display
  if (!first) shell.removeAttribute("id")
  if (plan.display === "grid") shell.style.setProperty("grid-template-columns", plan.columns, "important")
  return shell
}

const setRows = (shell: HTMLElement, plan: LayoutPlan, start: number, end: number) => {
  if (plan.display !== "grid") return
  const from = start === 0 ? 0 : plan.rows[start]!.start
  const to = end === plan.rows.length ? plan.tracks.sizes.length : plan.rows[end - 1]!.end
  shell.style.setProperty("grid-template-rows", plan.tracks.sizes.slice(from, to).map(size => `${size}px`).join(" "), "important")
}

const appendRow = (shell: HTMLElement, plan: LayoutPlan, row: Row, start: number) => {
  const nodes = row.items.map(item => {
    const clone = item.source.cloneNode(true) as LayoutElement
    if (plan.display === "grid") {
      const from = start === 0 ? 0 : plan.rows[start]!.start
      clone.style.setProperty("grid-column", `${item.column + 1} / ${item.columnEnd + 1}`, "important")
      clone.style.setProperty("grid-row", `${item.row - from + 1} / ${item.end - from + 1}`, "important")
    } else {
      clone.style.setProperty("flex", "none", "important")
      clone.style.setProperty("box-sizing", "border-box", "important")
      clone.style.setProperty("width", `${item.width}px`, "important")
      clone.style.setProperty("height", `${item.height}px`, "important")
    }
    return { clone, index: item.index }
  })
  for (const { clone, index } of nodes) {
    clone.dataset.h2pLayoutOrder = String(index)
    const next = [...shell.children].find(node => Number((node as HTMLElement).dataset.h2pLayoutOrder) > index)
    shell.insertBefore(clone, next ?? null)
  }
  return nodes.map(node => node.clone)
}

/** Refresh geometry without changing the source identities owned by an active flow. */
export const resizeLayoutFragment = (plan: LayoutPlan | undefined, shell: HTMLElement) => {
  const original = fragmentPlans.get(shell)
  if (shell.dataset.h2pLayoutFixed || !plan || shell.dataset.h2pLayoutSplit && original && !sameGroups(original, plan)) return false
  const nodes = [...shell.children] as HTMLElement[]
  const selected = nodes.map(node => plan.items.get(Number(node.dataset.h2pLayoutOrder)))
  if (selected.some(item => !item)) return false
  const from = shell.dataset.h2pContainerFragment === "start" ? 0 : Math.min(...selected.map(item => item!.row))
  if (plan.display === "grid") {
    shell.style.setProperty("grid-template-columns", plan.columns, "important")
    const to = Math.max(...selected.map(item => item!.end))
    shell.style.setProperty("grid-template-rows", plan.tracks.sizes.slice(from, to)
      .map(size => shell.dataset.h2pLayoutSplit ? "auto" : `${size}px`).join(" "), "important")
  }
  nodes.forEach((node, index) => {
    const item = selected[index]!
    if (plan.display === "grid") {
      node.style.setProperty("grid-column", `${item.column + 1} / ${item.columnEnd + 1}`, "important")
      node.style.setProperty("grid-row", `${item.row - from + 1} / ${item.end - from + 1}`, "important")
    } else {
      node.style.setProperty("width", `${item.width}px`, "important")
      if (!shell.dataset.h2pLayoutSplit) node.style.setProperty("height", `${item.height}px`, "important")
    }
  })
  return true
}

const rowBreak = (row: Row, edge: "breakBefore" | "breakAfter") =>
  row.items.map(item => getComputedStyle(item.source)[edge]).find(forcedBreak)

const allowsBreak = (before: Row, after: Row) =>
  rowBreak(before, "breakAfter") || rowBreak(after, "breakBefore") ||
  !(before.items.some(item => avoid(getComputedStyle(item.source).breakAfter)) ||
    after.items.some(item => avoid(getComputedStyle(item.source).breakBefore)))

/** Parallel content flows share one trial, so footnotes reserve space for every item. */
function* splitRow(plan: LayoutPlan, start: number, writer: PageWriter, path: ReadonlyArray<HTMLElement>): Generator<void, boolean, void> {
  const row = plan.rows[start]!
  // ponytail: spanning tracks and items that are themselves independent layouts stay whole.
  if ((plan.display === "grid" && row.end - row.start !== 1) ||
    row.items.some(item => avoid(getComputedStyle(item.source).breakInside) ||
      ["flex", "inline-flex", "grid", "inline-grid"].includes(getComputedStyle(item.source).display))) return false
  const flows = row.items.map(item => contentFlow(item.source, writer))
  const maps = flows.map(flow => flow.map), offsets = maps.map(() => 0)
  let first = true
  while (maps.some((map, index) => offsets[index]! < map.boundaries.length - 1)) {
    const shell = shellFor(plan, start === 0 && first)
    const nodes = appendRow(shell, plan, row, start)
    shell.dataset.h2pLayoutSplit = "true"
    if (plan.display === "grid") shell.style.setProperty("grid-template-rows", "auto", "important")
    const trial = writer.startTrial(plan.source, shell, path), ends = [...offsets]
    const replace = (index: number, end: number) => {
      const map = maps[index]!, previous = nodes[index]!
      const piece = flows[index]!.slice(map.boundaries[offsets[index]!]!, map.boundaries[end]!)
      if (!first && (offsets[index]! > 0 || map.total === 0)) piece.removeAttribute("id")
      for (const property of ["grid-column", "grid-row", "flex", "width", "box-sizing"]) {
        const value = previous.style.getPropertyValue(property)
        if (value) piece.style.setProperty(property, value, "important")
      }
      piece.dataset.h2pLayoutOrder = previous.dataset.h2pLayoutOrder!
      trial.update(() => previous.replaceWith(piece))
      nodes[index] = piece
    }
    offsets.forEach((offset, index) => replace(index, offset))
    let compatible = trial.layoutCompatible
    for (const [index, map] of maps.entries()) {
      if (!compatible) break
      let low = offsets[index]! + 1, high = map.boundaries.length - 1
      while (low <= high) {
        const middle = Math.floor((low + high) / 2)
        replace(index, middle)
        const fits = trial.fits(false)
        compatible = trial.layoutCompatible
        if (!compatible) break
        if (fits) { ends[index] = middle; low = middle + 1 }
        else high = middle - 1
        yield
      }
      if (!compatible) break
      ends[index] = yield* flows[index]!.breakAt(offsets[index]!, ends[index]!)
      replace(index, ends[index]!)
    }
    const fits = trial.fits()
    if (!compatible || !trial.layoutCompatible) {
      // ponytail: regrouping keeps the old row; full reflow needs a different progress model.
      shell.dataset.h2pLayoutFixed = "true"
      maps.forEach((map, index) => replace(index, map.boundaries.length - 1))
      if (trial.fits()) { trial.commit(); return true }
      trial.dispose()
      if (writer.items > 0) { writer.nextPage(); yield; continue }
      writer.forcePlace(plan.source, shell, path, `${plan.display} item remainder`)
      return true
    }
    const blocked = ends.every((end, index) => end === offsets[index])
    if (blocked || !fits) {
      if (!first) maps.forEach((map, index) => replace(index, map.boundaries.length - 1))
      trial.dispose()
      if (writer.items > 0) { writer.nextPage(); yield; continue }
      if (first) return false
      writer.forcePlace(plan.source, shell, path, `${plan.display} item remainder`)
      return true
    }
    trial.commit()
    ends.forEach((end, index) => { offsets[index] = end })
    first = false
    if (maps.some((map, index) => offsets[index]! < map.boundaries.length - 1)) writer.nextPage()
    yield
  }
  return !first
}

export function* layoutPaginationSteps(
  plan: LayoutPlan, writer: PageWriter, path: ReadonlyArray<HTMLElement>
): Generator<void, boolean, void> {
  let start = 0
  while (start < plan.rows.length) {
    // Page rules can change the available width; resolve tracks in that page's source layout.
    const resized = Math.abs(plan.source.getBoundingClientRect().width - plan.width) > epsilon ? writer.layoutPlan(plan.source) : undefined
    // A changed flex line topology cannot reuse a row cursor safely.
    if (resized && sameGroups(plan, resized)) plan = resized
    const row = plan.rows[start]!
    if (start === 0) writer.beginElement(rowBreak(row, "breakBefore"), row.items[0]!.source, writer.pageName, writer.pageName)
    const shell = shellFor(plan, start === 0)
    const trial = writer.startTrial(plan.source, shell, path)
    const added: LayoutElement[][] = []
    let end = start, allowedEnd = start
    while (end < plan.rows.length) {
      const current = plan.rows[end]!
      if (end > start && rowBreak(current, "breakBefore")) break
      trial.update(() => { added.push(appendRow(shell, plan, current, start)); setRows(shell, plan, start, end + 1) })
      if (!trial.fits()) {
        trial.update(() => added.pop()!.forEach(node => node.remove()))
        break
      }
      end++
      if (end === plan.rows.length || allowsBreak(current, plan.rows[end]!)) allowedEnd = end
      if (rowBreak(current, "breakAfter")) break
      yield
    }
    if (allowedEnd < end && writer.items > 0) end = allowedEnd
    trial.update(() => {
      added.slice(end - start).flat().forEach(node => node.remove())
      if (end > start) setRows(shell, plan, start, end)
    })
    if (end === start) {
      trial.dispose()
      if (added.length === 0 && (yield* splitRow(plan, start, writer, path))) end++
      else {
        if (writer.items > 0) { writer.nextPage(); continue }
        const forced = shellFor(plan, start === 0)
        appendRow(forced, plan, row, start)
        setRows(forced, plan, start, start + 1)
        writer.forcePlace(plan.source, forced, path, `${plan.display} row`)
        end++
      }
    } else trial.commit()
    writer.recordDecision({ code: "LAYOUT_FRAGMENTED", sourceRef: writer.refOf(plan.source),
      page: Number(writer.page.dataset.pageNumber), decision: `continue-${plan.display}-rows` })
    const after = rowBreak(plan.rows[end - 1]!, "breakAfter")
    start = end
    if (start < plan.rows.length) writer.beginElement(rowBreak(plan.rows[start]!, "breakBefore") ?? after ?? "page",
      plan.rows[start]!.items[0]!.source, writer.pageName, writer.pageName)
    else if (after) writer.requestBreak(after)
    yield
  }
  return true
}

/** A single stretched item can continue through its parent without losing sibling layout dependencies. */
export const canContinueLayoutChild = (source: HTMLElement) => {
  if ([...source.children].filter(node => getComputedStyle(node).display !== "none").length !== 1) return false
  const plan = layoutPlan(source)
  return plan?.rows.length === 1 && plan.rows[0]!.items.length === 1 &&
    !avoid(getComputedStyle(source).breakInside) &&
    (plan.display === "flex" && getComputedStyle(source).flexDirection.startsWith("column") || (plan.tracks.sizes.length === 1 && !/\bspan\b/.test(getComputedStyle(plan.rows[0]!.items[0]!.source).gridRowEnd)))
}

export const layoutLead = (plan: LayoutPlan, lead: (source: LayoutElement) => LayoutElement) => {
  const shell = shellFor(plan, true), row = plan.rows[0]!
  const nodes = appendRow(shell, plan, row, 0)
  shell.dataset.h2pLayoutSplit = "true"
  setRows(shell, plan, 0, 1)
  if (plan.display === "grid") shell.style.setProperty("grid-template-rows", "auto", "important")
  row.items.forEach((item, index) => {
    const piece = lead(item.source), node = nodes[index]!
    for (const name of ["grid-column", "grid-row", "flex", "width", "box-sizing"]) {
      const value = node.style.getPropertyValue(name)
      if (value) piece.style.setProperty(name, value, "important")
    }
    piece.dataset.h2pLayoutOrder = node.dataset.h2pLayoutOrder!
    node.replaceWith(piece)
  })
  return shell
}

/** Ancestor fragments keep the columns resolved with the complete child present. */
export const decorateLayoutContainer = (source: HTMLElement, clone: HTMLElement) => {
  const style = getComputedStyle(source)
  if (style.display === "grid") {
    clone.style.setProperty("grid-template-columns", style.gridTemplateColumns, "important")
    clone.style.setProperty("grid-template-rows", style.gridTemplateRows.replace(/[\d.]+px/g, "auto"), "important")
  }
}
