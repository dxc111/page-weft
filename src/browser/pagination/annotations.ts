import type { RenderRequest } from "../../contract.js"
import { PageweftError } from "../../errors.js"
import type { PaginationMetrics } from "./metrics.js"
import { scaleInto } from "./geometry.js"
import { canSplitText, fragment, preferredBreak, textMap } from "./text.js"

const referenceSelector = "[data-pageweft-annotation-ref]"
const bodySelector = "[data-pageweft-annotation]"
const idsOf = (element: Element) => (element.getAttribute("data-pageweft-annotation-ref") ?? "").trim().split(/\s+/).filter(Boolean)
const references = (root: Element) => [...(root.matches(referenceSelector) ? [root] : []), ...root.querySelectorAll(referenceSelector)]
const epsilon = .75

const anchorRect = (call: Element) => {
  if (getComputedStyle(call).visibility !== "visible") return undefined
  const range = document.createRange()
  range.selectNodeContents(call)
  return [...range.getClientRects(), ...call.getClientRects()].find(rect => rect.height > 0)
}

type Record = { id: string; body: HTMLElement; map: ReturnType<typeof textMap>; atomic: boolean }
type Cursor = { id: string; start: number; anchorPage: number; anchorY: number }
type Piece = { cursor: Cursor; end: number; node: HTMLElement; height: number; width: number; scale: number }

/** Ordered least-squares placement, after removing the fixed space between items. */
export const annotationPositions = (items: ReadonlyArray<{ anchor: number; height: number }>, height: number, gap: number): number[] | null => {
  if (items.length === 0) return []
  const offsets: number[] = []
  let total = 0
  const groups: { sum: number; count: number }[] = []
  for (const item of items) {
    offsets.push(total)
    groups.push({ sum: item.anchor - total, count: 1 })
    total += item.height + gap
    while (groups.length > 1) {
      const right = groups.at(-1)!, left = groups.at(-2)!
      if (left.sum / left.count <= right.sum / right.count) break
      groups.splice(-2, 2, { sum: left.sum + right.sum, count: left.count + right.count })
    }
  }
  const slack = height - (total - gap)
  if (slack < -epsilon) return null
  const positions = groups.flatMap(group => Array<number>(group.count).fill(Math.max(0, Math.min(Math.max(0, slack), group.sum / group.count))))
  return positions.map((position, index) => position + offsets[index]!)
}

export class Annotations {
  readonly records = new Map<string, Record>()
  readonly placed = new Set<string>()
  pending: Cursor[] = []
  readonly widthMm: number
  readonly gapMm: number
  readonly noteGap: number

  constructor(private readonly source: HTMLElement, readonly request: RenderRequest, warnings: string[]) {
    this.widthMm = request.annotations?.widthMm ?? 34
    this.gapMm = request.annotations?.gapMm ?? 6
    this.noteGap = (request.annotations?.noteGapMm ?? 2) * 96 / 25.4
    const bodies = [...source.querySelectorAll<HTMLElement>(bodySelector)]
    if (request.annotations) {
      const targets = new Map<string, HTMLElement>()
      for (const body of bodies) {
        if (!body.id || source.querySelectorAll(`#${CSS.escape(body.id)}`).length !== 1) {
          throw new PageweftError("INPUT_INVALID", "layout", "批注正文必须具有唯一且非空的 id")
        }
        if (body.parentElement?.closest(bodySelector)) throw new PageweftError("INPUT_INVALID", "layout", "批注正文不能互相嵌套")
        targets.set(body.id, body)
      }
      for (const call of references(source)) {
        if (call.closest(bodySelector)) continue
        for (const id of idsOf(call)) {
          const body = targets.get(id)
          if (!body) { warnings.push(`批注引用缺少对应正文：${id}`); continue }
          if (!this.records.has(id)) {
            const map = textMap(body)
            this.records.set(id, { id, body, map, atomic: body.matches("img,svg,canvas,video,table,pre") || !canSplitText(body) })
          }
        }
        const descriptions = [...new Set([...(call.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean),
          ...idsOf(call).filter(id => this.records.has(id))])]
        if (descriptions.length) call.setAttribute("aria-describedby", descriptions.join(" "))
        // Keep a point anchor inside text fragments, including at a paragraph end.
        if (call.childNodes.length === 0) call.append(document.createTextNode("\u2060"))
      }
      for (const body of bodies) if (!this.records.has(body.id)) warnings.push(`批注正文没有引用：${body.id}`)
    }
    // Annotation definitions are export metadata, never an inline appendix.
    bodies.forEach(body => body.remove())
  }

  get enabled() { return this.records.size > 0 }
  get reserveEmptyColumn() { return this.request.annotations?.reserveEmptyColumn !== false }
  bodyWidth(width: number, reserve = this.reserveEmptyColumn) {
    const result = width - (this.enabled && reserve ? this.widthMm + this.gapMm : 0)
    if (result <= 0) throw new PageweftError("INPUT_INVALID", "layout", "批注栏与栏间距没有为正文留下有效宽度")
    return result
  }

  hasAnchor(source: Element) {
    return references(source).some(call => idsOf(call).some(id => this.records.has(id) && !this.placed.has(id)))
  }

  visibleIds(source: Element) {
    // Source measurement is offscreen and normally hidden; preserve author visibility rules below it.
    const value = this.source.style.getPropertyValue("visibility")
    const priority = this.source.style.getPropertyPriority("visibility")
    this.source.style.setProperty("visibility", "visible", "important")
    try {
      return references(source).filter(call => anchorRect(call))
        .flatMap(idsOf).filter(id => this.records.has(id) && !this.placed.has(id))
    } finally { this.source.style.setProperty("visibility", value, priority) }
  }

  offsets(source: HTMLElement) {
    const offsets: number[] = []
    const walker = document.createTreeWalker(source, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
    let offset = 0, node: Node | null = source
    do {
      if (node instanceof Text) offset += node.data.length
      else if (node instanceof Element && node.matches(referenceSelector) && idsOf(node).some(id => this.records.has(id) && !this.placed.has(id))) offsets.push(offset)
    } while ((node = walker.nextNode()))
    return offsets
  }
}

export class AnnotationPage {
  private readonly incoming: Cursor[]
  private remaining: Cursor[] = []
  private pieces: Piece[] = []
  private valid = true
  private sealed = false

  constructor(readonly notes: Annotations, readonly area: HTMLElement, readonly body: HTMLElement,
    readonly page: number, readonly metrics: PaginationMetrics, readonly warnings: string[]) {
    this.incoming = notes.pending.map(cursor => ({ ...cursor }))
  }

  get hasContent() { return this.pieces.length > 0 }
  get needsColumn() { return this.incoming.length > 0 || this.anchors().size > 0 }

  needsColumnAfter(source: Element) {
    if (this.remaining.length > 0) return true
    const started = new Set(this.pieces.map(piece => piece.cursor.id))
    return this.notes.visibleIds(source).some(id => !started.has(id))
  }

  private anchors() {
    const anchors = new Map<string, DOMRect>()
    for (const call of references(this.body)) {
      const anchor = anchorRect(call)
      this.metrics.geometryReads++
      if (!anchor) continue
      for (const id of idsOf(call)) if (this.notes.records.has(id) && !this.notes.placed.has(id) && !anchors.has(id)) anchors.set(id, anchor)
    }
    return anchors
  }

  private item(cursor: Cursor, end: number): HTMLElement {
    const record = this.notes.records.get(cursor.id)!
    const last = record.map.boundaries.length - 1
    const node = document.createElement("div")
    node.className = "h2p-annotation"
    node.dataset.annotationId = cursor.id
    node.dataset.annotationAnchorPage = String(cursor.anchorPage)
    node.dataset.annotationAnchorY = String(cursor.anchorY)
    node.dataset.annotationFragment = cursor.start === 0 ? (end === last ? "only" : "first") : (end === last ? "last" : "middle")
    const content = cursor.start === 0 && end === last ? record.body.cloneNode(true) as HTMLElement
      : fragment(record.body, record.map, record.map.boundaries[cursor.start]!, record.map.boundaries[end]!)
    content.classList.add("h2p-annotation-body")
    if (cursor.start > 0) content.removeAttribute("id")
    if (cursor.start > 0) {
      const label = document.createElement("div")
      label.className = "h2p-annotation-continuation"
      label.setAttribute("aria-label", "批注续页")
      node.append(label)
    }
    node.append(content)
    if (end < last) {
      const label = document.createElement("div")
      label.className = "h2p-annotation-next"
      label.setAttribute("aria-label", "批注下页继续")
      node.append(label)
    }
    return node
  }

  private measure(cursor: Cursor, end: number): Piece {
    const node = this.item(cursor, end)
    this.area.append(node)
    this.metrics.geometryReads += 3
    let height = node.getBoundingClientRect().height
    let width = node.scrollWidth
    let scale = 1
    if (node.scrollWidth > this.area.clientWidth + epsilon || height > this.area.clientHeight + epsilon) {
      const record = this.notes.records.get(cursor.id)!
      if (record.atomic) {
        if (this.notes.request.oversizeMode !== "scale") {
          node.remove()
          throw new PageweftError("CONTENT_OVERSIZE", "layout", `批注 ${cursor.id} 超出空右栏；请拆分内容或允许缩放`)
        }
        const content = node.firstElementChild as HTMLElement
        content.remove()
        scale = scaleInto(content, node, this.area, this.metrics)
        if (scale < (this.notes.request.minScale ?? 0)) {
          node.remove()
          throw new PageweftError("CONTENT_OVERSIZE", "layout", `批注 ${cursor.id} 所需缩放低于 minScale`)
        }
        height = node.getBoundingClientRect().height
        width = node.getBoundingClientRect().width
      }
    }
    node.remove()
    return { cursor, end, node, height, width, scale }
  }

  private minimum(cursor: Cursor) {
    const record = this.notes.records.get(cursor.id)!
    const last = record.map.boundaries.length - 1
    if (record.atomic) return this.measure(cursor, last)
    let end = cursor.start + 1
    while (end < last && !record.map.text.slice(record.map.boundaries[cursor.start], record.map.boundaries[end]).trim()) end++
    return this.measure(cursor, end)
  }

  private fit(cursor: Cursor, height: number): Piece | undefined {
    const record = this.notes.records.get(cursor.id)!
    const last = record.map.boundaries.length - 1
    const whole = this.measure(cursor, last)
    if (whole.height <= height + epsilon && whole.width <= this.area.clientWidth + epsilon) return whole
    if (record.atomic) return undefined
    const minimum = this.minimum(cursor)
    if (minimum.height > height + epsilon || minimum.width > this.area.clientWidth + epsilon) return undefined
    let low = minimum.end, high = last - 1, best = minimum
    while (low <= high) {
      const middle = Math.floor((low + high) / 2)
      const piece = this.measure(cursor, middle)
      if (piece.height <= height + epsilon && piece.width <= this.area.clientWidth + epsilon) { best = piece; low = middle + 1 }
      else high = middle - 1
    }
    const preferred = Math.max(minimum.end, preferredBreak(record.map, cursor.start, best.end))
    return preferred === best.end ? best : this.measure(cursor, preferred)
  }

  layout() {
    if (this.sealed) return this.valid
    this.area.replaceChildren()
    this.pieces = []
    this.remaining = []
    this.valid = true
    const anchors = this.anchors()
    if (anchors.size === 0 && this.incoming.length === 0) return true
    const rect = this.area.getBoundingClientRect()
    this.metrics.geometryReads++
    let offset = 0
    const gap = this.notes.noteGap
    for (let index = 0; index < this.incoming.length; index++) {
      const cursor = this.incoming[index]!
      const piece = this.fit(cursor, rect.height - offset)
      if (!piece) {
        if (this.pieces.length === 0) throw new PageweftError("CONTENT_OVERSIZE", "layout", `批注 ${cursor.id} 无法在空右栏内继续`)
        this.remaining.push(...this.incoming.slice(index))
        break
      }
      this.place(piece, offset)
      offset += piece.height + gap
      if (piece.end < this.notes.records.get(cursor.id)!.map.boundaries.length - 1) {
        this.remaining.push({ ...cursor, start: piece.end }, ...this.incoming.slice(index + 1))
        break
      }
    }
    const fresh = [...anchors].map(([id, anchor]) => ({ id, start: 0, anchorPage: this.page, anchorY: anchor.top - rect.top }))
    const minimums = fresh.map(cursor => this.minimum(cursor))
    let reserved = minimums.reduce((sum, piece) => sum + piece.height + gap, 0) - (fresh.length ? gap : 0)
    if (fresh.length > 0 && (reserved > rect.height - offset + epsilon || this.remaining.length > 0)) {
      this.valid = false
      return false
    }
    const pieces: Piece[] = []
    let available = rect.height - offset
    for (let index = 0; index < fresh.length; index++) {
      const cursor = fresh[index]!
      reserved -= minimums[index]!.height
      const piece = this.fit(cursor, available - reserved)!
      if (!piece) { this.valid = false; return false }
      pieces.push(piece)
      available -= piece.height + gap
      if (index < fresh.length - 1) reserved -= gap
      if (piece.end < this.notes.records.get(cursor.id)!.map.boundaries.length - 1) this.remaining.push({ ...cursor, start: piece.end })
    }
    const positions = annotationPositions(pieces.map(piece => ({ anchor: piece.cursor.anchorY - offset, height: piece.height })), rect.height - offset, gap)
    if (!positions) { this.valid = false; return false }
    pieces.forEach((piece, index) => this.place(piece, offset + positions[index]!))
    return true
  }

  private place(piece: Piece, top: number) {
    piece.node.style.top = `${top}px`
    piece.node.dataset.annotationTop = String(top)
    piece.node.dataset.annotationHeight = String(piece.height)
    this.area.append(piece.node)
    this.pieces.push(piece)
  }

  seal() {
    if (this.sealed) return
    if (!this.layout()) throw new PageweftError("CONTENT_OVERSIZE", "layout", "正文锚点与批注首段无法同页排入")
    this.sealed = true
    this.notes.pending = this.remaining
    for (const piece of this.pieces) {
      this.notes.placed.add(piece.cursor.id)
      if (piece.scale < 1) this.warnings.push(`批注 ${piece.cursor.id} 已缩放至 ${(piece.scale * 100).toFixed(1)}%`)
    }
  }
}
