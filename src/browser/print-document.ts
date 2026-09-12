import type { PaginationReport } from "../pagination-report.js"
import type { PrintDocument } from "../print-document.js"
import { collectPrintMetadata } from "./print-metadata.js"
import { sanitizeSnapshot } from "./sanitize-snapshot.js"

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
  return Object.freeze({ html: `<!doctype html>${clone.documentElement.outerHTML}`,
    ...collectPrintMetadata(source, { pageCount: report.pageCount, geometry: report.diagnostics.pageGeometry,
      outline: report.outline ?? (tocOutline ? report.toc?.entries ?? [] : []), pageLabels: report.pageLabels }) })
}
