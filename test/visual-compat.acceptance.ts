import assert from "node:assert/strict"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { after, before, describe, it } from "node:test"
import puppeteer, { type Browser, type Page } from "puppeteer-core"
import { PDFDocument, PDFName, PDFRawStream } from "pdf-lib"
import { chromiumExecutable } from "./support/chromium.js"
import type { RenderRequest } from "../src/contract.js"
import type { PaginationReport } from "../src/pagination-report.js"

describe("transformed floats and composite image printing", () => {
  let browser: Browser, page: Page, image: string
  before(async () => {
    browser = await puppeteer.launch({ executablePath: await chromiumExecutable(), headless: true })
    page = await browser.newPage()
    await page.setContent("<!doctype html>")
    await page.addScriptTag({ content: await readFile("dist/public/render.js", "utf8") })
    image = await page.evaluate(() => {
      const canvas = document.createElement("canvas")
      canvas.width = 600; canvas.height = 2400
      const context = canvas.getContext("2d")!
      for (const [i, color] of ["#e82d2d", "#00a84f", "#146ae3", "#f1bc13"].entries()) {
        context.fillStyle = color; context.fillRect(0, i * 600, 600, 600)
        context.fillStyle = "white"; context.font = "bold 60px Arial"; context.fillText(`MARK ${i + 1}`, 100, i * 600 + 300)
      }
      return canvas.toDataURL()
    })
  })
  after(async () => { await browser?.close() })
  const render = (html: string, css: string) => page.evaluate(async ({ html, css }) => {
    const runtime = window as typeof window & { renderForPdf: (request: RenderRequest) => Promise<PaginationReport> }
    return runtime.renderForPdf({ html, css, format: "A4", landscape: false, marginMm: 20,
      printBackground: true, oversizeMode: "scale", resourceMode: "warn", pageTemplate: {} })
  }, { html, css })
  const savePdf = async (id: string, report: PaginationReport) => {
    const bytes = await page.pdf({ preferCSSPageSize: true, printBackground: true })
    const pdf = await PDFDocument.load(bytes)
    assert.equal(pdf.getPageCount(), report.pageCount)
    const images = pdf.context.enumerateIndirectObjects().filter(([, object]) => object instanceof PDFRawStream &&
      object.dict.get(PDFName.of("Subtype")) === PDFName.of("Image"))
    assert.ok(images.length > 0, `${id}: final PDF must contain the image`)
    if (process.env.PAGEWEFT_COMPAT_OUTPUT) {
      const directory = process.env.PAGEWEFT_COMPAT_OUTPUT
      await mkdir(directory, { recursive: true })
      await writeFile(path.join(directory, `${id}.pdf`), bytes)
      await writeFile(path.join(directory, `${id}.json`), JSON.stringify(report, null, 2))
    }
  }
  it("prints all four bands of a scaled percentage box containing an absolute image", async () => {
    // Inline ancestors around a block are valid DOM produced by web components.
    // Chromium used to omit this image while all DOM geometry checks passed.
    const report = await render(`<h1>TALL</h1><span><span><div class="ratio"><img src="${image}"></div></span></span><p>AFTER</p>`,
      "@page{size:A4;margin:20mm}.ratio{position:relative;overflow:hidden;padding-top:400%}" +
      "img{display:block;position:absolute;left:0;top:0;width:100%}")
    assert.ok(report.diagnostics.decisions.some(d => d.code === "OVERSIZE_SCALED"))
    await savePdf("composite-tall", report)
  })
  for (const constraints of ["max-width:50%", "padding:10%", "min-width:40%;max-width:60%", "padding:10%;box-sizing:border-box"]) {
    it(`preserves float percentage constraints with an identity transform: ${constraints}`, async () => {
      const css = `@page{size:A4;margin:20mm}figure{float:left;margin:0;width:50%;${constraints}}.inner{height:100px}`
      const measure = () => page.$eval(".h2p-output figure", e => ({ width: e.getBoundingClientRect().width,
        child: e.firstElementChild!.getBoundingClientRect().width, height: e.getBoundingClientRect().height }))
      await render('<figure><div class="inner">PHOTO</div></figure><p>BODY</p>', css)
      const expected = await measure()
      await render('<figure><div class="inner" style="transform:scale(1)">PHOTO</div></figure><p>BODY</p>', css)
      const actual = await measure()
      for (const key of ["width", "child", "height"] as const) assert.ok(Math.abs(actual[key] - expected[key]) < 0.1, JSON.stringify({ actual, expected }))
    })
  }
  it("reports negative and horizontal painted bounds without flagging an intentionally cropped image", async () => {
    const report = await page.evaluate(async () => {
      const runtime = window as typeof window & { renderForPdf: (r: Partial<RenderRequest>) => Promise<PaginationReport> }
      return runtime.renderForPdf({ html: '<div style="position:relative;left:-50px;width:900px;height:40px">OVERFLOW</div>' +
        '<div style="width:80px;height:30px;overflow:hidden;break-inside:avoid"><div style="width:2000px;height:20px">CROPPED</div></div>',
        css: '@page{size:A4;margin:20mm}', format: 'A4', marginMm: 20, oversizeMode: 'overflow', pageTemplate: {} })
    })
    assert.ok(report.diagnostics.visualOverflow!.items.some(item => item.left > 40 && item.right > 100 && item.sourceRef))
    assert.ok(report.diagnostics.visualOverflow!.items.every(item => item.right < 1000), "authored clipping must be respected")
  })
  it("keeps author div decorations off the generated float containing block", async () => {
    await render('<figure><div class="inner">PHOTO</div></figure><p>BODY</p>',
      '@page{size:A4;margin:20mm}div{padding:10px;box-sizing:border-box;background:yellow}' +
      'div::before{content:"DECORATION"}figure{float:left;width:40%;margin:0}.inner{transform:rotate(15deg);height:100px;background:green}')
    const styles = await page.$$eval('.h2p-float-slot,.h2p-float-content', elements => elements.map(e => {
      const s = getComputedStyle(e)
      return { background: s.backgroundColor, padding: s.padding, sizing: s.boxSizing, before: getComputedStyle(e, '::before').content }
    }))
    assert.equal(styles.length, 2)
    for (const style of styles) assert.deepEqual(style, { background: 'rgba(0, 0, 0, 0)', padding: '0px', sizing: 'content-box', before: 'none' })
  })
  for (const side of ["left", "right"]) for (const angle of [-15, 15, 30]) {
    it(`keeps a ${side} float rotated ${angle} degrees inside the page with text wrapping`, async () => {
      const text = "Float wrapping must preserve every word. ".repeat(12)
      const report = await render(`<h1>ROTATED FLOAT</h1><figure><div class="rotated"><img src="${image}"></div></figure>` +
        Array.from({ length: 10 }, (_, i) => `<p>BODY_${i} ${text}</p>`).join(""),
      `@page{size:A4;margin:20mm}body{font:16px/24px Arial}figure{float:${side};width:35%;margin:10px;break-inside:avoid}` +
        `.rotated{transform:rotate(${angle}deg)}img{display:block;width:100%;height:150px}p{margin:0 0 12px}`)
      const geometry = await page.evaluate(() => {
        const image = document.querySelector<HTMLImageElement>(".h2p-output img")!, box = image.getBoundingClientRect()
        const body = image.closest(".h2p-page-body")!.getBoundingClientRect()
        const paragraph = image.closest(".h2p-page-body")!.querySelector("p")
        const range = document.createRange()
        if (paragraph) range.selectNodeContents(paragraph)
        return { left: box.left - body.left, top: box.top - body.top, right: body.right - box.right,
          hasAdjacentText: [...range.getClientRects()].some(r => r.top < box.bottom && r.bottom > box.top &&
            (r.left >= box.right - 1 || r.right <= box.left + 1)) }
      })
      assert.ok(geometry.left >= -1 && geometry.right >= -1 && geometry.top >= -1, JSON.stringify(geometry))
      assert.equal(geometry.hasAdjacentText, true, "the image must share its vertical space with body text")
      assert.equal(report.diagnostics.decisions.some(d => d.code === "OVERSIZE_SCALED"), false)
      await savePdf(`float-${side}-${angle}`, report)
    })
  }
})
