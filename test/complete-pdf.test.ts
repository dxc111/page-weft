import assert from "node:assert/strict"
import { it } from "node:test"
import { PDFDocument, PDFName } from "pdf-lib"
import { completePdf, InputError, PageweftError } from "../src/node.js"

it("validates serialized print metadata and rejects PDF mismatches before returning output", async () => {
  const pdf = await PDFDocument.create()
  pdf.addPage([148 * 72 / 25.4, 210 * 72 / 25.4])
  const bytes = await pdf.save()
  const document = { pageCount: 1, widthMm: 148, heightMm: 210, outline: [], targets: [] }
  assert.equal(await completePdf(bytes, document), bytes)
  await assert.rejects(completePdf(bytes, { ...document, pageCount: NaN }), InputError)
  await assert.rejects(completePdf(bytes, { ...document, widthMm: 210 }),
    (error) => error instanceof PageweftError && error.code === "RENDER_FAILED" && error.phase === "export")
  const target = { id: "a", page: 1, xMm: 20, yMm: 20 }
  await assert.rejects(completePdf(bytes, { ...document, targets: [target, target] }), InputError)
  await assert.rejects(completePdf(new Uint8Array([1, 2, 3]), document),
    (error) => error instanceof PageweftError && error.phase === "export")
})

it("validates each sheet size and bookmark bounds in mixed-size documents", async () => {
  const pdf = await PDFDocument.create()
  pdf.addPage([148 * 72 / 25.4, 210 * 72 / 25.4])
  pdf.addPage([297 * 72 / 25.4, 210 * 72 / 25.4])
  const bytes = await pdf.save()
  const pageSizes = [{ widthMm: 148, heightMm: 210 }, { widthMm: 297, heightMm: 210 }]
  const metadata = { pageCount: 2, widthMm: 148, heightMm: 210, pageSizes,
    outline: [{ id: "wide", title: "Wide", level: 1, page: 2, pageLabel: "2", children: [] }],
    targets: [{ id: "wide", page: 2, xMm: 250, yMm: 20 }] }
  assert.equal((await PDFDocument.load(await completePdf(bytes, metadata))).getPageCount(), 2)
  await assert.rejects(completePdf(bytes, { ...metadata, pageSizes: pageSizes.slice(0, 1) }), InputError)
  await assert.rejects(completePdf(bytes, { ...metadata, pageSizes: [...pageSizes].reverse() }), PageweftError)
  await assert.rejects(completePdf(bytes, { ...metadata, targets: [{ ...metadata.targets[0]!, xMm: 310 }] }), InputError)
})

it("writes document information together with bookmarks and page labels", async () => {
  const pdf = await PDFDocument.create()
  pdf.addPage([148 * 72 / 25.4, 210 * 72 / 25.4])
  const bytes = await pdf.save()
  const document = { pageCount: 1, widthMm: 148, heightMm: 210,
    outline: [{ id: "intro", title: "Introduction", level: 1, page: 1, pageLabel: "i", children: [] }],
    targets: [{ id: "intro", page: 1, xMm: 12, yMm: 12 }],
    pageLabels: [{ page: 1, section: 0, label: "i", number: 1, sectionPage: 1, sectionPages: 1 }] }
  const completed = await PDFDocument.load(await completePdf(bytes, document,
    { title: "Research", author: "Author", creator: "", producer: "" }), { updateMetadata: false })
  assert.equal(completed.getTitle(), "Research")
  assert.equal(completed.getAuthor(), "Author")
  assert.equal(completed.getCreator(), "")
  assert.equal(completed.getProducer(), "")
  assert.equal(completed.getPageCount(), 1)
  assert.ok(completed.catalog.has(PDFName.of("Outlines")))
  assert.ok(completed.catalog.has(PDFName.of("PageLabels")))
  const { pageLabels, ...unlabelled } = document
  const plain = await PDFDocument.load(await completePdf(bytes, { ...unlabelled, outline: [] },
    { title: "Plain" }), { updateMetadata: false })
  assert.equal(plain.getTitle(), "Plain")
  assert.equal(plain.getProducer(), pdf.getProducer())
  await assert.rejects(completePdf(bytes, document, { title: 123 } as never), InputError)
})
