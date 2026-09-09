import { Either, Schema } from "effect"
import { PDFDocument, PDFHexString, PDFName, PDFNumber, type PDFDict, type PDFRef } from "pdf-lib"
import { InputError, inputErrorFromParse } from "../contract.js"
import { PageweftError, restoreRenderError } from "../errors.js"
import type { PrintDocument } from "../print-document.js"
import { tocEntrySchema } from "../pagination-report.js"
import { flattenToc, type TocEntry } from "../toc.js"

const positive = Schema.Number.pipe(Schema.finite(), Schema.positive())
const pageNumber = positive.pipe(Schema.int())
const metadata = Schema.Struct({
  pageCount: pageNumber, widthMm: positive, heightMm: positive, outline: Schema.Array(tocEntrySchema),
  targets: Schema.Array(Schema.Struct({ id: Schema.String, page: pageNumber,
    xMm: Schema.Number.pipe(Schema.finite()), yMm: Schema.Number.pipe(Schema.finite()) }))
})

/** Validate a host-printed PDF and attach bookmarks, without launching or rerendering Chromium. */
export const completePdf = async (bytes: Uint8Array, document: Omit<PrintDocument, "html">): Promise<Uint8Array> => {
  try {
    const decoded = Schema.decodeUnknownEither(metadata)(document)
    if (Either.isLeft(decoded)) throw inputErrorFromParse(decoded.left)
    if (!(bytes instanceof Uint8Array) || !bytes.length) throw new InputError({ message: "PDF bytes 必须是非空 Uint8Array" })
    const data = decoded.right
    const pdf = await PDFDocument.load(bytes, { updateMetadata: false })
    if (pdf.getPageCount() !== data.pageCount || pdf.getPages().some((page) =>
      Math.abs(page.getWidth() * 25.4 / 72 - data.widthMm) > .5 ||
      Math.abs(page.getHeight() * 25.4 / 72 - data.heightMm) > .5)) {
      throw new PageweftError("RENDER_FAILED", "export", "PDF 页数或纸张尺寸与预览不一致；请直接打印 printDocument.html 并使用 CSS 纸张设置")
    }
    const targets = new Map(data.targets.map((target) => [target.id, target]))
    if (targets.size !== data.targets.length) throw new InputError({ message: "PDF 书签目标 ID 不能重复" })
    for (const item of flattenToc(data.outline)) {
      const target = targets.get(item.id)
      if (!target || target.page !== item.page || item.page < 1 || item.page > data.pageCount ||
        target.xMm < -.5 || target.xMm > data.widthMm + .5 || target.yMm < -.5 || target.yMm > data.heightMm + .5) {
        throw new InputError({ message: `无效的 PDF 书签目标：${item.id}` })
      }
    }
    if (!data.outline.length) return bytes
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
