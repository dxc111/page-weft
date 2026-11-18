import { Either, Schema } from "effect"
import { PDFDocument, PDFHexString, PDFName, PDFNumber, PDFDict, PDFRawStream, PDFBool, type PDFRef } from "pdf-lib"
import { InputError, inputErrorFromParse } from "../contract.js"
import { PageweftError, restoreRenderError } from "../errors.js"
import type { PrintDocument } from "../print-document.js"
import { tocEntrySchema } from "../pagination-report.js"
import { flattenToc, type TocEntry } from "../toc.js"
import { PageLabelSchema } from "../page-numbering.js"
import { RenderEvents, eventHandler, type RenderEventHandler, type RenderEventOptions } from "../render-events.js"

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
const eventOptions = Schema.Struct({ onEvent: Schema.optional(Schema.declare<RenderEventHandler>(
  (value): value is RenderEventHandler => typeof value === "function")) })

// CoreGraphics misplaces tiling patterns painted directly in transparency groups.
// Keep group compositing intact, but give its content a normal Form coordinate space.
const normalizePatternGroups = (pdf: PDFDocument): boolean => {
  const name = PDFName.of
  let changed = false
  // ponytail: leave tagged Forms intact; moving their content also needs structure-tree remapping.
  for (const [ref, object] of pdf.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream)) continue
    const dict = object.dict
    const group = dict.lookupMaybe(name("Group"), PDFDict)
    if (dict.lookupMaybe(name("Subtype"), PDFName) !== name("Form") ||
      group?.lookupMaybe(name("S"), PDFName) !== name("Transparency") ||
      group.lookupMaybe(name("I"), PDFBool)?.asBoolean() !== true ||
      group.lookupMaybe(name("K"), PDFBool)?.asBoolean() === true ||
      !dict.lookupMaybe(name("Resources"), PDFDict)?.lookupMaybe(name("Pattern"), PDFDict)?.keys().length ||
      dict.has(name("StructParents"))) continue
    const content = object.clone(pdf.context)
    content.dict.delete(name("Group"))
    content.dict.delete(name("Matrix"))
    const wrapper = pdf.context.stream("/Content Do\n")
    for (const [key, value] of dict.entries()) {
      if (!["Length", "Filter", "DecodeParms", "Resources"].some((field) => key === name(field))) {
        wrapper.dict.set(key, value)
      }
    }
    const resources = pdf.context.obj({ XObject: { Content: pdf.context.register(content) } })
    const colorSpace = dict.lookup(name("Resources"), PDFDict).get(name("ColorSpace"))
    if (colorSpace) resources.set(name("ColorSpace"), colorSpace)
    wrapper.dict.set(name("Resources"), resources)
    pdf.context.assign(ref, wrapper)
    changed = true
  }
  return changed
}

/** Validate a host-printed PDF and attach bookmarks, without launching or rerendering Chromium. */
export const completePdf = async (bytes: Uint8Array, document: Omit<PrintDocument, "html">, info?: PdfMetadata,
  options: RenderEventOptions = {}): Promise<Uint8Array> => {
  const events = new RenderEvents(eventHandler(options))
  try {
    const validated = Schema.decodeUnknownEither(eventOptions, { onExcessProperty: "error" })(options)
    if (Either.isLeft(validated)) throw inputErrorFromParse(validated.left)
    events.update({ type: "stage", stage: "export" })
    const result = await finishPdf(bytes, document, info)
    events.complete("pdf", document.pageCount)
    return result
  } catch (error) { throw events.fail(error, "export") }
}

const finishPdf = async (bytes: Uint8Array, document: Omit<PrintDocument, "html">, info?: PdfMetadata): Promise<Uint8Array> => {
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
    const normalized = normalizePatternGroups(pdf)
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
    if (!data.outline.length) return normalized || data.pageLabels || Object.keys(details).length ? pdf.save() : bytes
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
