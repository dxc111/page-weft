const directItems = (list) => [...list.children].filter((child) => child.tagName === "LI")

const integerAttribute = (element, name) => {
  if (!element.hasAttribute(name)) return undefined
  const value = Number.parseInt(element.getAttribute(name) ?? "", 10)
  return Number.isFinite(value) ? value : undefined
}

const owningItem = (list, leaf) => {
  let current = leaf
  while (current && current.parentElement !== list) current = current.parentElement
  return current?.tagName === "LI" ? current : undefined
}

export const orderedListOrdinal = (list, item) => {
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

export const decorateListContainer = (source, clone, leaf, continued) => {
  if (source.tagName === "OL") {
    const item = owningItem(source, leaf)
    const ordinal = item ? orderedListOrdinal(source, item) : undefined
    if (ordinal !== undefined) clone.setAttribute("start", String(ordinal))
  }

  if (source.tagName === "LI" && continued) {
    clone.dataset.h2pListContinuation = ""
  }
}
