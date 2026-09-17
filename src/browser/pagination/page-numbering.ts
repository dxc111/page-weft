import type { RenderRequest } from "../../contract.js"
import { PageweftError } from "../../errors.js"
import { formatPageNumber, type PageLabel } from "../../page-numbering.js"

const invalid = (message: string): never => { throw new PageweftError("INPUT_INVALID", "layout", `sections: ${message}`) }

export const prepareSections = (source: HTMLElement, request: RenderRequest) => {
  if (!request.sections?.length) return
  const visibility = source.style.visibility
  source.style.setProperty("visibility", "visible", "important")
  let previous: Element | undefined
  try {
    source.querySelectorAll("[data-pageweft-section-start]").forEach(node => node.removeAttribute("data-pageweft-section-start"))
    request.sections.forEach((section, index) => {
      let matches: NodeListOf<HTMLElement>
      try { matches = source.querySelectorAll<HTMLElement>(section.from) }
      catch { return invalid(`无效选择器 ${section.from}`) }
      if (matches.length !== 1) return invalid(`起点必须唯一匹配：${section.from}`)
      const node = matches[0]!
      if (previous && !(previous.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING)) {
        return invalid(`起点次序错误：${section.from}`)
      }
      const style = getComputedStyle(node)
      if (!node.getClientRects().length || style.visibility !== "visible" || style.display === "contents" ||
        node.closest('[hidden], [aria-hidden="true"]')) return invalid(`起点不可见：${section.from}`)
      if (style.display === "inline" || node.closest("td,th,thead,tfoot")) return invalid(`起点必须是可分页的块：${section.from}`)
      node.dataset.pageweftSectionStart = String(index + 1)
      if (!["left", "right", "recto", "verso"].includes(style.breakBefore)) {
        node.style.setProperty("break-before", "page", "important")
      }
      previous = node
    })
  } finally { source.style.visibility = visibility }
}

/** Physical locations stay stable; only this pass assigns logical folios. */
export const resolvePageLabels = (request: RenderRequest): PageLabel[] | undefined => {
  if (request.sections === undefined && request.numbering === undefined) return undefined
  const pages = [...document.querySelectorAll<HTMLElement>(".h2p-output > .h2p-page")]
  const starts = new Map<number, number>()
  for (const [index, page] of pages.entries()) {
    for (const node of page.querySelectorAll<HTMLElement>("[data-pageweft-section-start]")) {
      const section = Number(node.dataset.pageweftSectionStart)
      if (section < 1 || section > (request.sections?.length ?? 0) || !Number.isInteger(section)) continue
      if (!starts.has(section)) starts.set(section, index + 1)
    }
  }
  let last = 0
  for (let section = 1; section <= (request.sections?.length ?? 0); section++) {
    const page = starts.get(section)
    if (!page || page <= last) invalid(`起点丢失或多个编号区间位于同一页：${request.sections![section - 1]!.from}`)
    last = page!
  }
  let section = 0
  let first = 1
  let numbering = request.numbering ?? {}
  let value = numbering === false ? 0 : (numbering.start ?? 1) - 1
  return pages.map((page, index) => {
    const physical = index + 1
    if (starts.get(section + 1) === physical) {
      const rule = request.sections![section++]!
      numbering = rule.numbering ?? numbering
      if (rule.numbering && rule.numbering.start !== undefined) value = rule.numbering.start - 1
      first = physical
    }
    const end = starts.get(section + 1) ?? pages.length + 1
    const number = numbering === false ? null : ++value
    if (number !== null && !Number.isSafeInteger(number)) invalid("页码超过安全整数范围")
    const label = numbering === false ? "" : `${numbering.prefix ?? ""}${formatPageNumber(number!, numbering.style)}`
    page.dataset.pageweftPageLabel = label
    page.dataset.pageweftSection = String(section)
    return { page: physical, section, number, label, sectionPage: physical - first + 1, sectionPages: end - first }
  })
}
