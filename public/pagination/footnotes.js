import {
  createFootnoteFlow,
  createFootnoteStage,
  placeFootnoteContinuations
} from "./footnote-flow.js"

export { translateFootnoteCss } from "./footnote-css.js"

const bodySelector = '[role~="doc-footnote"][id], [data-footnote][id]'
const callSelector = '[role~="doc-noteref"][href^="#"], [data-footnote-ref][href^="#"]'
const blockDisplays = new Set(["block", "flow-root", "list-item", "table-cell", "flex", "grid"])

const hasFootnoteFloat = (element) => element !== null
  && getComputedStyle(element).getPropertyValue("--h2p-footnote-float").trim() === "footnote"

const optionOf = (body, property, allowed, fallback) => {
  const value = getComputedStyle(body).getPropertyValue(property).trim().toLowerCase()
  return allowed.includes(value) ? value : fallback
}

const bodyOptions = (body) => Object.freeze({
  display: optionOf(body, "--h2p-footnote-display", ["block", "inline", "compact"], "block"),
  policy: optionOf(body, "--h2p-footnote-policy", ["auto", "line", "block"], "auto")
})

const targetId = (call) => {
  const href = call.getAttribute("href") ?? ""
  if (!href.startsWith("#")) return undefined
  try {
    return decodeURIComponent(href.slice(1))
  } catch {
    return href.slice(1)
  }
}

const uniqueId = (source, index) => {
  let id = `h2p-footnote-${index}`
  while (source.querySelector(`#${CSS.escape(id)}`)) id += "-next"
  return id
}

const generatedCall = (id) => {
  const call = document.createElement("a")
  call.href = `#${id}`
  call.setAttribute("role", "doc-noteref")
  return call
}

const markPolicyOwner = (call, policy, source) => {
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

const emptyStage = () => ({
  sync() {},
  allowsCommit: () => true,
  commit: () => ({ ids: [], continuations: [] }),
  dispose() {}
})

export class FootnoteRegistry {
  constructor(records) {
    this.records = records
  }

  get size() {
    return this.records.size
  }

  idsFrom(fragment) {
    const calls = [
      ...(fragment.matches?.("[data-h2p-footnote-ref]") ? [fragment] : []),
      ...fragment.querySelectorAll("[data-h2p-footnote-ref]")
    ]
    return [...new Set(calls.map((call) => call.dataset.h2pFootnoteRef).filter(Boolean))]
  }

  hasBlockPolicy(source) {
    return source.hasAttribute("data-h2p-footnote-policy-block")
  }

  hasLinePolicy(source) {
    return source.matches?.('[data-h2p-footnote-policy="line"]')
      || source.querySelector('[data-h2p-footnote-policy="line"]') !== null
  }

  linePolicyOffsets(source) {
    const calls = [...source.querySelectorAll('[data-h2p-footnote-policy="line"]')]
    if (calls.length === 0) return []
    const wanted = new Set(calls)
    const offsets = []
    const walker = document.createTreeWalker(source, NodeFilter.SHOW_TEXT)
    let total = 0
    let node
    while ((node = walker.nextNode())) {
      let parent = node.parentElement
      while (parent && parent !== source && !wanted.has(parent)) parent = parent.parentElement
      if (wanted.has(parent)) offsets.push(total)
      total += node.data.length
    }
    return [...new Set(offsets)].sort((left, right) => left - right)
  }

  startStage(container, started, fits, fragment) {
    if (this.records.size === 0) return emptyStage()
    const stage = createFootnoteStage({ records: this.records, container, started, fits })
    stage.sync(this.idsFrom(fragment))
    return {
      ...stage,
      sync: (nextFragment) => stage.sync(this.idsFrom(nextFragment))
    }
  }

  placeContinuations(queue, container, fits) {
    return placeFootnoteContinuations({ records: this.records, queue, container, fits })
  }
}

export const prepareFootnotes = (source, warnings, scanFloated = false) => {
  const bodies = new Map([...source.querySelectorAll(bodySelector)].map((body) => [body.id, body]))
  const options = new Map([...bodies].map(([id, body]) => [id, bodyOptions(body)]))
  const referenced = new Set([...source.querySelectorAll(callSelector)].map(targetId).filter(Boolean))
  const floated = scanFloated
    ? [...source.querySelectorAll("*")].filter((element) =>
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

  const records = new Map()
  for (const call of source.querySelectorAll(callSelector)) {
    const id = targetId(call)
    const body = id ? bodies.get(id) : undefined
    if (!id || !body) {
      warnings.push(`脚注引用缺少对应正文：${id || "空目标"}`)
      continue
    }
    if (!records.has(id)) {
      const number = records.size + 1
      const settings = options.get(id) ?? bodyOptions(body)
      records.set(id, {
        id,
        body,
        flow: createFootnoteFlow(body),
        number,
        label: call.textContent?.trim() || String(number),
        ...settings
      })
    }
    const record = records.get(id)
    call.dataset.h2pFootnoteRef = id
    call.setAttribute("aria-describedby", id)
    if (!call.textContent?.trim()) call.textContent = record.label
    markPolicyOwner(call, record.policy, source)
  }

  for (const [id, body] of bodies) {
    if (records.has(id)) body.remove()
    else warnings.push(`脚注正文没有引用，保留在普通文档流：${id}`)
  }
  return new FootnoteRegistry(records)
}
