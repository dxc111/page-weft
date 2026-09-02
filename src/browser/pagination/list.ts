// TypeScript source; bundled for the browser runtime.
const directItems = (list: HTMLElement) =>
  [...list.children].filter((child): child is HTMLElement => child instanceof HTMLElement && child.tagName === "LI")

const integerAttribute = (element: Element, name: string) => {
  if (!element.hasAttribute(name)) return undefined
  const value = Number.parseInt(element.getAttribute(name) ?? "", 10)
  return Number.isFinite(value) ? value : undefined
}

const owningItem = (list: HTMLElement, leaf: HTMLElement) => {
  let current: HTMLElement | null = leaf
  while (current && current.parentElement !== list) current = current.parentElement
  return current?.tagName === "LI" ? current : undefined
}

export const orderedListOrdinal = (list: HTMLOListElement, item: HTMLElement) => {
  const items = directItems(list)
  const step = list.hasAttribute("reversed") ? -1 : 1
  let value = integerAttribute(list, "start")
    ?? (step < 0 ? items.length : 1)

  for (const candidate of items) {
    value = integerAttribute(candidate, "value") ?? value
    if (candidate === item) return value
    value += step
  }
  return undefined
}

export const decorateListContainer = (
  source: HTMLElement,
  clone: HTMLElement,
  leaf: HTMLElement,
  continued: boolean
) => {
  if (source.tagName === "OL") {
    const list = source as HTMLOListElement
    const item = owningItem(list, leaf)
    const ordinal = item ? orderedListOrdinal(list, item) : undefined
    if (ordinal !== undefined) clone.setAttribute("start", String(ordinal))
  }

  if (source.tagName === "LI" && continued) {
    clone.dataset.h2pListContinuation = ""
  }
}
