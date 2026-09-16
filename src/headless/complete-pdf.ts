import { Either, Schema } from "effect"
import { PDFDocument, PDFHexString, PDFName, PDFNumber, type PDFDict, type PDFRef } from "pdf-lib"
import { InputError, inputErrorFromParse } from "../contract.js"
import { PageweftError, restoreRenderError } from "../errors.js"
import type { PrintDocument } from "../print-document.js"
import { tocEntrySchema } from "../pagination-report.js"
import { flattenToc, type TocEntry } from "../toc.js"
import { PageLabelSchema } from "../page-numbering.js"

const positive = Schema.Number.pipe(Schema.finite(), Schema.positive())
const pageNumber = positive.pipe(Schema.int())
const metadata = Schema.Struct({
  pageCount: pageNumber, widthMm: positive, heightMm: positive, outline: Schema.Array(tocEntrySchema),
  pageSizes: Schema.optional(Schema.Array(Schema.Struct({ widthMm: positive, heightMm: positive }))),
  pageLabels: Schema.optional(Schema.Array(PageLabelSchema)),
  targets: Schema.Array(Schema.Struct({ id: Schema.String, page: pageNumber,
    xMm: Schema.Number.pipe(Schema.finite()), yMm: Schema.Number.pipe(Schema.finite()) }))
})
const information = Schema.Struct({
  title: Schema.optional(Schema.String), author: Schema.optional(Schema.String),
  creator: Schema.optional(Schema.String), producer: Schema.optional(Schema.String)
})
export type PdfMetadata = typeof information.Type

/** Validate a host-printed PDF and attach bookmarks, without launching or rerendering Chromium. */
export const completePdf = async (bytes: Uint8Array, document: Omit<PrintDocument, "html">, info?: PdfMetadata): Promise<Uint8Array> => {
  try {
    const decoded = Schema.decodeUnknownEither(metadata)(document)
    if (Either.isLeft(decoded)) throw inputErrorFromParse(decoded.left)
    const decodedInfo = Schema.decodeUnknownEither(information)(info ?? {})
    if (Either.isLeft(decodedInfo)) throw inputErrorFromParse(decodedInfo.left)
    const details = decodedInfo.right
    if (!(bytes instanceof Uint8Array) || !bytes.length) throw new InputError({ message: "PDF bytes 必须是非空 Uint8Array" })
    const data = decoded.right
    if (data.pageSizes && data.pageSizes.length !== data.pageCount) {
      throw new InputError({ message: "PDF 纸张尺寸必须按物理页顺序完整提供" })
    }
    const sizeOf = (index: number) => data.pageSizes?.[index] ?? data
    const pdf = await PDFDocument.load(bytes, { updateMetadata: false })
    if (pdf.getPageCount() !== data.pageCount || pdf.getPages().some((page, index) =>
      Math.abs(page.getWidth() * 25.4 / 72 - sizeOf(index).widthMm) > .5 ||
      Math.abs(page.getHeight() * 25.4 / 72 - sizeOf(index).heightMm) > .5)) {
      throw new PageweftError("RENDER_FAILED", "export", "PDF 页数或纸张尺寸与预览不一致；请直接打印 printDocument.html 并使用 CSS 纸张设置")
    }
    const targets = new Map(data.targets.map((target) => [target.id, target]))
    if (data.pageLabels) {
      if (data.pageLabels.length !== data.pageCount || data.pageLabels.some((label, index) =>
        label.page !== index + 1 || label.sectionPages > data.pageCount || label.sectionPage > label.sectionPages ||
        (label.number === null ? label.label !== "" : !label.label))) {
        throw new InputError({ message: "PDF 页标签必须按物理页顺序完整提供，且编号状态有效" })
      }
      const nums = data.pageLabels.flatMap((label, index) => [index,
        pdf.context.obj({ P: PDFHexString.fromText(label.label) })])
      pdf.catalog.set(PDFName.of("PageLabels"), pdf.context.obj({ Nums: nums }))
    }
    if (targets.size !== data.targets.length) throw new InputError({ message: "PDF 书签目标 ID 不能重复" })
    for (const item of flattenToc(data.outline)) {
      const target = targets.get(item.id)
      const size = sizeOf(item.page - 1)
      if (!target || target.page !== item.page || item.page < 1 || item.page > data.pageCount ||
        target.xMm < -.5 || target.xMm > size.widthMm + .5 || target.yMm < -.5 || target.yMm > size.heightMm + .5) {
        throw new InputError({ message: `无效的 PDF 书签目标：${item.id}` })
      }
    }
    if (details.title !== undefined) pdf.setTitle(details.title)
    if (details.author !== undefined) pdf.setAuthor(details.author)
    if (details.creator !== undefined) pdf.setCreator(details.creator)
    if (details.producer !== undefined) pdf.setProducer(details.producer)
    if (!data.outline.length) return data.pageLabels || Object.keys(details).length ? pdf.save() : bytes
    const root = pdf.context.obj({ Type: "Outlines" })
    const rootRef = pdf.context.register(root)
    const append = (entries: ReadonlyArray<TocEntry>, parent: PDFDict, parentRef: PDFRef): number => {
      const nodes = entries.map((item) => {
        const target = targets.get(item.id)!
        const page = pdf.getPage(target.page - 1)
        const node = pdf.context.obj({ Title: PDFHexString.fromText(item.title), Parent: parentRef,
          Dest: [page.ref, "XYZ", target.xMm * 72 / 25.4, page.getHeight() - target.yMm * 72 / 25.4, null] })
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
    append(data.outline, root, rootRef)
    pdf.catalog.set(PDFName.of("Outlines"), rootRef)
    return await pdf.save()
  } catch (error) { throw restoreRenderError(error, "export") }
}
