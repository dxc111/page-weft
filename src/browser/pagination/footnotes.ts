import { warn, type RenderUpdates } from "../render-updates.js"
// TypeScript source; bundled for the browser runtime.
import type { LayoutElement } from "./layout-element.js"
import {
  createFootnoteFlow,
  createFootnoteStage,
  placeFootnoteContinuations,
  type FootnoteContinuation,
  type FootnoteDisplay,
  type FootnotePolicy,
  type FootnoteRecord
} from "./footnote-flow.js"

export { translateFootnoteCss } from "./footnote-css.js"

const bodySelector = '[role~="doc-footnote"][id], [data-footnote][id]'
const callSelector = '[role~="doc-noteref"][href^="#"], [data-footnote-ref][href^="#"]'
const blockDisplays = new Set(["block", "flow-root", "list-item", "table-cell", "flex", "grid"])

type Fits = () => boolean
type RegistryStage = Readonly<{
  sync: (fragment: LayoutElement) => void
  allowsCommit: () => boolean
  commit: () => { ids: string[]; continuations: FootnoteContinuation[] }
  dispose: () => void
}>

const hasFootnoteFloat = (element: HTMLElement | null) => element !== null
  && getComputedStyle(element).getPropertyValue("--h2p-footnote-float").trim() === "footnote"

const optionOf = <Choice extends string>(
  body: HTMLElement,
  property: string,
  allowed: ReadonlyArray<Choice>,
  fallback: Choice
): Choice => {
  const value = getComputedStyle(body).getPropertyValue(property).trim().toLowerCase()
  return allowed.includes(value as Choice) ? value as Choice : fallback
}

const bodyOptions = (body: HTMLElement) => Object.freeze({
  display: optionOf<FootnoteDisplay>(body, "--h2p-footnote-display", ["block", "inline", "compact"], "block"),
  policy: optionOf<FootnotePolicy>(body, "--h2p-footnote-policy", ["auto", "line", "block"], "auto")
})

const targetId = (call: HTMLElement) => {
  const href = call.getAttribute("href") ?? ""
  if (!href.startsWith("#")) return undefined
  try {
    return decodeURIComponent(href.slice(1))
  } catch {
    return href.slice(1)
  }
}

const uniqueId = (source: HTMLElement, index: number) => {
  let id = `h2p-footnote-${index}`
  while (source.querySelector(`#${CSS.escape(id)}`)) id += "-next"
  return id
}

const generatedCall = (id: string) => {
  const call = document.createElement("a")
  call.href = `#${id}`
  call.setAttribute("role", "doc-noteref")
  return call
}

const markPolicyOwner = (call: HTMLElement, policy: FootnotePolicy, source: HTMLElement) => {
  call.dataset.h2pFootnotePolicy = policy
  if (policy !== "block") return
  let owner = call.parentElement
  while (owner && owner !== source) {
    if (blockDisplays.has(getComputedStyle(owner).display)) {
      owner.dataset.h2pFootnotePolicyBlock = ""
      return
    }
    owner = owner.parentElement
  }
  source.dataset.h2pFootnotePolicyBlock = ""
}

const emptyStage = (): RegistryStage => ({
  sync() {},
  allowsCommit: () => true,
  commit: () => ({ ids: [] as string[], continuations: [] as FootnoteContinuation[] }),
  dispose() {}
})

export class FootnoteRegistry {
  constructor(readonly records: ReadonlyMap<string, FootnoteRecord>) {}

  get size() {
    return this.records.size
  }

  idsFrom(fragment: LayoutElement): string[] {
    const calls = [
      ...(fragment.matches?.("[data-h2p-footnote-ref]") ? [fragment] : []),
      ...fragment.querySelectorAll<HTMLElement>("[data-h2p-footnote-ref]")
    ]
    return [...new Set(calls
      .map((call) => call.dataset.h2pFootnoteRef)
      .filter((id): id is string => Boolean(id)))]
  }

  hasBlockPolicy(source: Element) {
    return source.hasAttribute("data-h2p-footnote-policy-block")
  }

  hasLinePolicy(source: Element) {
    return source.matches?.('[data-h2p-footnote-policy="line"]')
      || source.querySelector('[data-h2p-footnote-policy="line"]') !== null
  }

  linePolicyOffsets(source: HTMLElement) {
    const calls = [...source.querySelectorAll<HTMLElement>('[data-h2p-footnote-policy="line"]')]
    if (calls.length === 0) return []
    const wanted = new Set(calls)
    const offsets: number[] = []
    const walker = document.createTreeWalker(source, NodeFilter.SHOW_TEXT)
    let total = 0
    let node: Node | null
    while ((node = walker.nextNode())) {
      if (!(node instanceof Text)) continue
      let parent = node.parentElement
      while (parent && parent !== source && !wanted.has(parent)) parent = parent.parentElement
      if (parent && wanted.has(parent)) offsets.push(total)
      total += node.data.length
    }
    return [...new Set(offsets)].sort((left, right) => left - right)
  }

  startStage(
    container: HTMLElement,
    started: Set<string>,
    fits: Fits,
    fragment: LayoutElement
  ): RegistryStage {
    if (this.records.size === 0) return emptyStage()
    const stage = createFootnoteStage({ records: this.records, container, started, fits })
    stage.sync(this.idsFrom(fragment))
    return {
      ...stage,
      sync: (nextFragment: LayoutElement) => stage.sync(this.idsFrom(nextFragment))
    }
  }

  placeContinuations(queue: ReadonlyArray<FootnoteContinuation>, container: HTMLElement, fits: Fits) {
    return placeFootnoteContinuations({ records: this.records, queue, container, fits })
  }
}

export const prepareFootnotes = (source: HTMLElement, warnings: string[], scanFloated = false, events?: RenderUpdates) => {
  const bodies = new Map([...source.querySelectorAll<HTMLElement>(bodySelector)].map((body) => [body.id, body]))
  const options = new Map([...bodies].map(([id, body]) => [id, bodyOptions(body)]))
  const referenced = new Set([...source.querySelectorAll<HTMLElement>(callSelector)]
    .map(targetId)
    .filter((id): id is string => Boolean(id)))
  const floated = scanFloated
    ? [...source.querySelectorAll<HTMLElement>("*")].filter((element) =>
        hasFootnoteFloat(element) && !hasFootnoteFloat(element.parentElement)
      )
    : []

  floated.forEach((body, index) => {
    if (body.id && referenced.has(body.id)) return
    const id = body.id || uniqueId(source, index + 1)
    body.id = id
    bodies.set(id, body)
    options.set(id, bodyOptions(body))
    body.replaceWith(generatedCall(id))
  })

  const records = new Map<string, FootnoteRecord>()
  for (const call of source.querySelectorAll<HTMLElement>(callSelector)) {
    const id = targetId(call)
    const body = id ? bodies.get(id) : undefined
    if (!id || !body) {
      warn(warnings, events, "FOOTNOTE_BODY_MISSING", `脚注引用缺少对应正文：${id || "空目标"}`)
      continue
    }
    if (!records.has(id)) {
      const number = records.size + 1
      const settings = options.get(id) ?? bodyOptions(body)
      records.set(id, {
        id,
        flow: createFootnoteFlow(body),
        number,
        label: call.textContent?.trim() || String(number),
        ...settings
      })
    }
    const record = records.get(id)
    if (!record) continue
    call.dataset.h2pFootnoteRef = id
    call.setAttribute("aria-describedby", id)
    if (!call.textContent?.trim()) call.textContent = record.label
    markPolicyOwner(call, record.policy, source)
  }

  for (const [id, body] of bodies) {
    if (records.has(id)) body.remove()
    else warn(warnings, events, "FOOTNOTE_REFERENCE_MISSING", `脚注正文没有引用，保留在普通文档流：${id}`)
  }
  return new FootnoteRegistry(records)
}
