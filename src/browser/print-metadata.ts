import type { PaginationReport } from "../pagination-report.js"
import type { PrintDocument } from "../print-document.js"
import { flattenToc, type TocEntry } from "../toc.js"

export type PrintMetadataInput = Readonly<{
  pageCount: number
  geometry: PaginationReport["diagnostics"]["pageGeometry"]
  outline: ReadonlyArray<TocEntry>
  pageLabels?: PaginationReport["pageLabels"]
}>

const freezeEntries = (entries: ReadonlyArray<TocEntry>): ReadonlyArray<TocEntry> =>
  Object.freeze(entries.map(entry => Object.freeze({ ...entry, children: freezeEntries(entry.children) })))

/** Native pages start inside @page margins; preview and template pages include those margins. */
export const collectPrintMetadata = (source: Document, input: PrintMetadataInput): Omit<PrintDocument, "html"> => {
  const { geometry, pageCount, pageLabels } = input
  const outline = freezeEntries(input.outline)
  const fullSheet = source.querySelector("style[data-h2p-paginated-view], style[data-pageweft-template]") !== null
  const pages = new Map([...source.querySelectorAll(".h2p-output > .h2p-page")].map((page, index) => [page, index]))
  const targets = [...new Set(flattenToc(outline).map(entry => entry.id))].map(id => {
    const node = source.getElementById(id)
    const page = node?.closest(".h2p-page")
    const index = page ? pages.get(page) ?? -1 : -1
    if (!node || !page || index < 0) throw new Error(`PDF 书签目标不存在：${id}`)
    const bounds = node.getBoundingClientRect()
    const area = page.getBoundingClientRect()
    const margins = geometry.pages ? geometry.pages[index]!.margins :
      (index === 0 ? geometry.firstPageMargins ?? geometry.margins : geometry.margins)
    return Object.freeze({ id, page: index + 1,
      xMm: (bounds.left - area.left) * 25.4 / 96 + (fullSheet ? 0 : margins.left),
      yMm: (bounds.top - area.top) * 25.4 / 96 + (fullSheet ? 0 : margins.top) })
  })
  return Object.freeze({ pageCount, widthMm: geometry.width, heightMm: geometry.height,
    ...(geometry.pages ? { pageSizes: Object.freeze(geometry.pages.map(page => Object.freeze({ widthMm: page.width, heightMm: page.height }))) } : {}),
    ...(pageLabels ? { pageLabels: Object.freeze(pageLabels.map(label => Object.freeze({ ...label }))) } : {}),
    outline, targets: Object.freeze(targets) })
}
