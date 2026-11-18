import type { PageGeometry, PaginationReport } from "../../pagination-report.js"
import type { PageWriter } from "./page-writer.js"
import { finishMetrics } from "./metrics.js"
import { collectVisualOverflow } from "./visual-overflow.js"

export const warningSummary = (warnings: ReadonlyArray<string>): string[] => warnings.length > 100
  ? [...warnings.slice(0, 99), `另有 ${warnings.length - 99} 条警告未展开`] : [...warnings]

export const collectPaginationReport = (writer: PageWriter, pageGeometry: PageGeometry, sourceHeight: number): PaginationReport => {
  const { warnings, decisions, metrics } = writer
  const pageOverflows = writer.pages.flatMap((page, index) => {
    const content = page.querySelector<HTMLElement>(".h2p-page-content")
    const overflow = Math.max(0, (content?.scrollHeight ?? 0) - (content?.clientHeight ?? 0))
    return overflow > 1 ? [{ page: index + 1, pixels: overflow }] : []
  })
  const blankPages = writer.pages
    .filter((page) => page.dataset.pageBlank === "true")
    .map((page) => Number(page.dataset.pageNumber))
  const listContinuations = writer.pages.flatMap((page) =>
    [...page.querySelectorAll<HTMLElement>("li[data-h2p-list-continuation]")].map((item) => ({
      page: Number(page.dataset.pageNumber),
      sourceRef: item.dataset.h2pSourceRef ?? "source-unknown"
    }))
  )
  const orderedListStarts = writer.pages.flatMap((page) =>
    [...page.querySelectorAll<HTMLOListElement>("ol[data-h2p-container-fragment][start]")].map((list) => ({
      page: Number(page.dataset.pageNumber),
      start: Number(list.getAttribute("start"))
    }))
  )
  const footnotePages = writer.pages.flatMap((page) =>
    [...page.querySelectorAll<HTMLElement>(".h2p-footnote")].map((item) => ({
      page: Number(page.dataset.pageNumber),
      id: item.dataset.h2pFootnoteId,
      number: Number(item.dataset.h2pFootnoteNumber),
      display: item.dataset.h2pFootnoteDisplay,
      fragment: item.dataset.h2pFootnoteFragment
    }))
  )
  const footnoteCalls = writer.pages.flatMap((page) =>
    [...page.querySelectorAll<HTMLElement>("[data-h2p-footnote-ref]")].map((call) => ({
      page: Number(page.dataset.pageNumber),
      id: call.dataset.h2pFootnoteRef,
      policy: call.dataset.h2pFootnotePolicy
    }))
  )
  const firstFootnoteArea = writer.pages
    .map((page) => page.querySelector<HTMLElement>(".h2p-footnotes:not(:empty)"))
    .find((area): area is HTMLElement => area !== null)
  const footnoteAreaStyle = firstFootnoteArea ? getComputedStyle(firstFootnoteArea) : undefined
  const warningCount = warnings.length
  const annotationPages = writer.pages.flatMap((page, index) =>
    [...page.querySelectorAll<HTMLElement>(".h2p-annotation")].map(item => ({
      page: index + 1, id: item.dataset.annotationId!, anchorPage: Number(item.dataset.annotationAnchorPage),
      anchorY: Number(item.dataset.annotationAnchorY), top: Number(item.dataset.annotationTop),
      height: Number(item.dataset.annotationHeight), fragment: item.dataset.annotationFragment!
    })))
  const decisionCount = decisions.length
  const report: PaginationReport = {
    pageCount: writer.pages.length,
    warnings: warningSummary(warnings),
    diagnostics: {
      sourceHeight,
      pageGeometry: { ...pageGeometry, pages: writer.pageLayouts },
      pageHeight: writer.pages[0]?.querySelector<HTMLElement>(".h2p-page-content")?.clientHeight ?? 0,
      firstPageSide: "right",
      blankPageCount: blankPages.length,
      blankPages: blankPages.slice(0, 100),
      pageOverflow: {
        count: pageOverflows.length,
        maxPixels: Math.max(0, ...pageOverflows.map(({ pixels }) => pixels)),
        pages: pageOverflows.slice(0, 100)
      },
      visualOverflow: collectVisualOverflow(writer.pages),
      lists: {
        continuationCount: listContinuations.length,
        continuations: listContinuations.slice(0, 100),
        orderedFragmentStarts: orderedListStarts.slice(0, 100)
      },
      footnotes: {
        defined: writer.footnotes.size,
        placed: writer.placedFootnotes.size,
        continuationCount: footnotePages
          .filter(({ fragment }) => fragment !== undefined && ["middle", "last"].includes(fragment)).length,
        areaStyle: footnoteAreaStyle ? {
          maxHeight: footnoteAreaStyle.maxHeight,
          borderTopWidth: footnoteAreaStyle.borderTopWidth,
          borderTopStyle: footnoteAreaStyle.borderTopStyle
        } : null,
        calls: footnoteCalls.slice(0, 100),
        pages: footnotePages.slice(0, 100)
      },
      ...(writer.annotations.enabled ? { annotations: {
        defined: writer.annotations.records.size, placed: writer.annotations.placed.size,
        continuationCount: annotationPages.filter(item => ["middle", "last"].includes(item.fragment)).length,
        pages: annotationPages.slice(0, 100)
      } } : {}),
      warningCount,
      decisionCount,
      decisions: decisions.slice(0, 100),
      performance: finishMetrics(metrics, writer.pages)
    }
  }
  return report
}
