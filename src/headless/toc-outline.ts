import { PDFDocument, PDFHexString, PDFName, PDFNumber, type PDFDict, type PDFRef } from "pdf-lib"
import type { Page } from "puppeteer-core"
import { flattenToc, type TocEntry, type TocReport } from "../toc.js"

type Margins = Readonly<{ top: number; left: number }>
type Geometry = Readonly<{ margins: Margins; firstPageMargins?: Margins }>

export const addTocOutline = async (
  bytes: Uint8Array,
  browserPage: Page,
  toc: TocReport,
  pageCount: number,
  geometry: Geometry
): Promise<Uint8Array> => {
  const locations = await browserPage.evaluate((ids) => ids.map((id) => {
    const node = document.getElementById(id)
    const page = node?.closest<HTMLElement>(".h2p-page")
    if (!node || !page) throw new Error(`PDF 书签目标不存在：${id}`)
    const bounds = node.getBoundingClientRect()
    const pageBounds = page.getBoundingClientRect()
    return { id, page: Number(page.dataset.pageNumber), x: bounds.left - pageBounds.left, y: bounds.top - pageBounds.top }
  }), [...new Set(flattenToc(toc.entries).map(({ id }) => id))])
  const targets = new Map(locations.map((location) => [location.id, location]))
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false })
  if (pdf.getPageCount() !== pageCount) throw new Error("PDF 页数与目录分页结果不一致")
  const root = pdf.context.obj({ Type: "Outlines" })
  const rootRef = pdf.context.register(root)
  const append = (entries: ReadonlyArray<TocEntry>, parent: PDFDict, parentRef: PDFRef): number => {
    const nodes = entries.map((item) => {
      const target = targets.get(item.id)!
      if (target.page !== item.page) throw new Error(`PDF 书签目标页不一致：${item.id}`)
      const page = pdf.getPage(target.page - 1)
      const margins = target.page === 1 ? geometry.firstPageMargins ?? geometry.margins : geometry.margins
      // DOM coordinates are content-box CSS pixels; PDF uses points from the paper's bottom-left.
      const x = target.x * 72 / 96 + margins.left * 72 / 25.4
      const y = page.getHeight() - target.y * 72 / 96 - margins.top * 72 / 25.4
      const node = pdf.context.obj({
        Title: PDFHexString.fromText(item.title),
        Parent: parentRef,
        Dest: [page.ref, "XYZ", x, y, null]
      })
      return { item, node, ref: pdf.context.register(node) }
    })
    let count = nodes.length
    nodes.forEach(({ item, node, ref }, index) => {
      if (index > 0) node.set(PDFName.of("Prev"), nodes[index - 1]!.ref)
      if (index + 1 < nodes.length) node.set(PDFName.of("Next"), nodes[index + 1]!.ref)
      count += append(item.children, node, ref)
    })
    if (nodes.length) {
      parent.set(PDFName.of("First"), nodes[0]!.ref)
      parent.set(PDFName.of("Last"), nodes.at(-1)!.ref)
      parent.set(PDFName.of("Count"), PDFNumber.of(count))
    }
    return count
  }
  append(toc.entries, root, rootRef)
  pdf.catalog.set(PDFName.of("Outlines"), rootRef)
  return pdf.save()
}
