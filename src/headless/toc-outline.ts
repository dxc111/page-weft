import type { Page } from "puppeteer-core"
import { flattenToc, type TocReport } from "../toc.js"
import type { PageGeometry } from "../pagination-report.js"
import { completePdf } from "./complete-pdf.js"
import type { PageLabel } from "../page-numbering.js"

export const addTocOutline = async (
  bytes: Uint8Array,
  browserPage: Page,
  toc: TocReport,
  pageCount: number,
  geometry: PageGeometry,
  pageLabels?: ReadonlyArray<PageLabel>
): Promise<Uint8Array> => {
  const locations = await browserPage.evaluate((ids) => ids.map((id) => {
    const node = document.getElementById(id)
    const page = node?.closest<HTMLElement>(".h2p-page")
    if (!node || !page) throw new Error(`PDF 书签目标不存在：${id}`)
    const bounds = node.getBoundingClientRect()
    const pageBounds = page.querySelector(".h2p-page-content")!.getBoundingClientRect()
    return { id, page: Number(page.dataset.pageNumber), x: bounds.left - pageBounds.left, y: bounds.top - pageBounds.top }
  }), [...new Set(flattenToc(toc.entries).map(({ id }) => id))])
  return completePdf(bytes, { pageCount, widthMm: geometry.width, heightMm: geometry.height,
    ...(geometry.pages ? { pageSizes: geometry.pages.map(page => ({ widthMm: page.width, heightMm: page.height })) } : {}),
    ...(pageLabels ? { pageLabels } : {}),
    outline: toc.entries, targets: locations.map((target) => {
      const margins = geometry.pages?.[target.page - 1]?.margins ??
        (target.page === 1 ? geometry.firstPageMargins ?? geometry.margins : geometry.margins)
      return { id: target.id, page: target.page,
        xMm: target.x * 25.4 / 96 + margins.left, yMm: target.y * 25.4 / 96 + margins.top }
    }) })
}
