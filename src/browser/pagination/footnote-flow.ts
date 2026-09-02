// TypeScript source; bundled for the browser runtime.
type TextEntry = Readonly<{ node: Text; start: number; end: number }>
type TextMap = Readonly<{
  nodes: ReadonlyArray<TextEntry>
  total: number
  boundaries: ReadonlyArray<number>
}>

export type FootnoteDisplay = "block" | "inline" | "compact"
export type FootnotePolicy = "auto" | "line" | "block"
export type FootnoteFlow = Readonly<{ body: HTMLElement; map: TextMap; atomic: boolean }>
export type FootnoteRecord = Readonly<{
  id: string
  number: number
  label: string
  display: FootnoteDisplay
  policy: FootnotePolicy
  flow: FootnoteFlow
}>
export type FootnoteContinuation = { id: string; startIndex: number }
type Fits = () => boolean

const textMap = (root: HTMLElement): TextMap => {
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
  return { nodes, total, boundaries }
}

const positionAt = (map: TextMap, offset: number) => {
  const entry = map.nodes.find(({ end }) => offset <= end) ?? map.nodes.at(-1)
  if (!entry) return undefined
  return { node: entry.node, offset: Math.max(0, Math.min(entry.node.data.length, offset - entry.start)) }
}

export const createFootnoteFlow = (body: HTMLElement): FootnoteFlow => {
  const map = textMap(body)
  const atomic = body.querySelector("img, svg, canvas, video, table, pre") !== null || map.total === 0
  return Object.freeze({ body, map, atomic })
}

const bodySlice = (record: FootnoteRecord, startIndex: number, endIndex: number): HTMLElement => {
  const { body, map } = record.flow
  if (startIndex === 0 && endIndex === map.boundaries.length - 1) {
    return body.cloneNode(true) as HTMLElement
  }
  const from = positionAt(map, map.boundaries[startIndex]!)
  const to = positionAt(map, map.boundaries[endIndex]!)
  const shell = body.cloneNode(false) as HTMLElement
  if (startIndex > 0) shell.removeAttribute("id")
  if (!from || !to) return shell
  const range = document.createRange()
  range.setStart(from.node, from.offset)
  range.setEnd(to.node, to.offset)
  shell.append(range.cloneContents())
  return shell
}

const itemFor = (record: FootnoteRecord, startIndex: number, endIndex: number) => {
  const lastIndex = record.flow.map.boundaries.length - 1
  const item = document.createElement("div")
  item.className = "h2p-footnote"
  item.dataset.h2pFootnoteId = record.id
  item.dataset.h2pFootnoteNumber = String(record.number)
  item.dataset.h2pFootnoteDisplay = record.display
  item.dataset.h2pFootnoteFragment = startIndex === 0
    ? (endIndex === lastIndex ? "only" : "first")
    : (endIndex === lastIndex ? "last" : "middle")
  const marker = document.createElement("span")
  marker.className = "h2p-footnote-marker"
  marker.textContent = `${record.label}.`
  marker.setAttribute("aria-hidden", "true")
  const body = bodySlice(record, startIndex, endIndex)
  body.classList.add("h2p-footnote-body")
  if (startIndex > 0) body.dataset.h2pFootnoteContinuation = ""
  item.append(marker, body)
  return item
}

const fitRecord = (
  record: FootnoteRecord,
  startIndex: number,
  container: HTMLElement,
  fits: Fits,
  allowSplit = true
) => {
  const lastIndex = record.flow.map.boundaries.length - 1
  let node = itemFor(record, startIndex, lastIndex)
  container.append(node)
  if (fits()) return { node, endIndex: lastIndex }
  node.remove()
  if (record.flow.atomic || !allowSplit) return { endIndex: startIndex }

  let low = startIndex + 1
  let high = lastIndex
  let best = startIndex
  while (low <= high) {
    const middle = Math.floor((low + high) / 2)
    const candidate = itemFor(record, startIndex, middle)
    container.append(candidate)
    if (fits()) {
      best = middle
      low = middle + 1
    } else high = middle - 1
    candidate.remove()
  }
  if (best === startIndex) return { endIndex: startIndex }
  node = itemFor(record, startIndex, best)
  container.append(node)
  return { node, endIndex: best }
}

const queueAfter = (
  ids: ReadonlyArray<string>,
  records: ReadonlyMap<string, FootnoteRecord>,
  firstIndex: number,
  firstStart = 0
): FootnoteContinuation[] => ids.slice(firstIndex)
  .flatMap((id, index) => records.has(id) ? [{ id, startIndex: index === 0 ? firstStart : 0 }] : [])

export const createFootnoteStage = ({
  records,
  container,
  started,
  fits
}: Readonly<{
  records: ReadonlyMap<string, FootnoteRecord>
  container: HTMLElement
  started: Set<string>
  fits: Fits
}>) => {
  const nodes: HTMLElement[] = []
  let desired: string[] = []
  let continuations: FootnoteContinuation[] = []
  let allowed = true
  let active = true

  const clear = () => {
    nodes.splice(0).forEach((node) => node.remove())
    continuations = []
    allowed = true
  }
  const sync = (nextIds: ReadonlyArray<string>) => {
    if (!active) return
    clear()
    desired = nextIds.filter((id) => !started.has(id) && records.has(id))
    for (let index = 0; index < desired.length; index += 1) {
      const record = records.get(desired[index]!)
      if (!record) continue
      const strictPolicyFollows = desired.slice(index + 1)
        .some((id) => records.get(id)?.policy !== "auto")
      const result = fitRecord(record, 0, container, fits, !strictPolicyFollows)
      if (result.node) nodes.push(result.node)
      if (result.endIndex === record.flow.map.boundaries.length - 1) continue
      continuations = queueAfter(desired, records, index, result.endIndex)
      const laterPoliciesAllowDeferral = desired.slice(index + 1)
        .every((id) => records.get(id)?.policy === "auto")
      allowed = (result.endIndex > 0 || record.policy === "auto") && laterPoliciesAllowDeferral
      break
    }
  }
  return {
    sync,
    allowsCommit: () => allowed,
    commit: () => {
      if (!active) return { ids: [], continuations: [] }
      active = false
      desired.forEach((id) => started.add(id))
      return { ids: desired, continuations }
    },
    dispose: () => {
      if (!active) return
      active = false
      clear()
    }
  }
}

export const placeFootnoteContinuations = ({
  records,
  queue,
  container,
  fits
}: Readonly<{
  records: ReadonlyMap<string, FootnoteRecord>
  queue: ReadonlyArray<FootnoteContinuation>
  container: HTMLElement
  fits: Fits
}>) => {
  const remaining = queue.map((entry) => ({ ...entry }))
  const placed: string[] = []
  while (remaining.length > 0) {
    const current = remaining[0]!
    const record = records.get(current.id)
    if (!record) {
      remaining.shift()
      continue
    }
    const result = fitRecord(record, current.startIndex, container, fits)
    if (!result.node) {
      container.append(itemFor(record, current.startIndex, record.flow.map.boundaries.length - 1))
      placed.push(current.id)
      remaining.shift()
      return { remaining, placed, stalled: current.id }
    }
    placed.push(current.id)
    const lastIndex = record.flow.map.boundaries.length - 1
    if (result.endIndex < lastIndex) {
      current.startIndex = result.endIndex
      break
    }
    remaining.shift()
  }
  return { remaining, placed }
}
