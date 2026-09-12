import type { PaginationReport } from "../pagination-report.js"
import type { PrintDocument } from "../print-document.js"
import { flattenToc, type TocEntry } from "../toc.js"
import { sanitizeSnapshot } from "./sanitize-snapshot.js"

const freezeEntries = (entries: ReadonlyArray<TocEntry>): ReadonlyArray<TocEntry> =>
  Object.freeze(entries.map((entry) => Object.freeze({ ...entry, children: freezeEntries(entry.children) })))

export const createPrintDocument = (source: Document, report: PaginationReport, tocOutline: boolean): PrintDocument => {
  const clone = source.cloneNode(true) as Document
  const styles = [...source.querySelectorAll("style")]
  clone.querySelectorAll("style").forEach((style, index) => {
    // Print-media normalization mutates CSSOM; textContent alone loses those rules.
    const sheet = styles[index]?.sheet
    if (sheet) style.textContent = [...sheet.cssRules].map((rule) => rule.cssText).join("\n")
  })
  clone.querySelectorAll("[data-h2p-paginated-view]").forEach((node) => node.remove())
  sanitizeSnapshot(clone)
  if (!clone.querySelector("base")) {
    const base = clone.createElement("base")
    base.href = source.baseURI
    clone.head.prepend(base)
  }
  const outline = freezeEntries(report.outline ?? (tocOutline ? report.toc?.entries ?? [] : []))
  const targets = [...new Set(flattenToc(outline).map(({ id }) => id))].map(id => {
    const node = source.getElementById(id)!
    const page = node.closest<HTMLElement>(".h2p-page")!
    const rect = node.getBoundingClientRect()
    const paper = page.getBoundingClientRect()
    return Object.freeze({ id, page: Number(page.dataset.pageNumber),
      xMm: (rect.left - paper.left) * 25.4 / 96, yMm: (rect.top - paper.top) * 25.4 / 96 })
  })
  const { width, height, pages } = report.diagnostics.pageGeometry
  return Object.freeze({ html: `<!doctype html>${clone.documentElement.outerHTML}`,
    ...(report.pageLabels ? { pageLabels: Object.freeze(report.pageLabels.map(label => Object.freeze({ ...label }))) } : {}),
    pageCount: report.pageCount, widthMm: width, heightMm: height,
    ...(pages ? { pageSizes: Object.freeze(pages.map(page => Object.freeze({ widthMm: page.width, heightMm: page.height }))) } : {}),
    outline, targets: Object.freeze(targets) })
}
