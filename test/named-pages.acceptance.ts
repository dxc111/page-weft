import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { after, before, describe, it } from "node:test"
import puppeteer, { type Browser, type Page } from "puppeteer-core"
import { PDFArray, PDFDict, PDFDocument, PDFName } from "pdf-lib"
import type { PaginatedViewRequest } from "../src/index.js"
import { chromiumExecutable } from "./support/chromium.js"
import { nodeLibrary } from "./support/library.js"

describe("named pages", () => {
  let browser: Browser
  let page: Page
  before(async () => {
    browser = await puppeteer.launch({ executablePath: await chromiumExecutable(), headless: true })
    page = await browser.newPage()
    const bundle = await readFile("dist/index.js", "utf8")
    await page.setRequestInterception(true)
    page.on("request", request => request.respond(request.url().endsWith("browser.js")
      ? { contentType: "text/javascript", body: bundle }
      : { contentType: "text/html", body: '<!doctype html><div id="preview"></div>' }))
    await page.goto("http://localhost/named-pages")
  })
  after(async () => { await browser?.close() })

  const render = (input: PaginatedViewRequest) => page.evaluate(async input => {
    const entry = "/browser.js"
    const { PaginatedView } = await import(entry) as typeof import("../src/index.js")
    const view = new PaginatedView(document.querySelector("#preview")!)
    try {
      const result = await view.render(input)
      return { report: result.report, snapshot: result.printDocument, pages: result.pages.map(page => {
        const rect = page.getBoundingClientRect()
        const body = page.querySelector<HTMLElement>(".h2p-page-content")!
        const area = body.getBoundingClientRect()
        const noteStyle = page.ownerDocument.defaultView!.getComputedStyle(page.querySelector(".h2p-footnotes")!)
        return { name: page.dataset.pageName, text: body.textContent, ids: [...body.querySelectorAll("[id]")].map(node => node.id),
          width: rect.width * 25.4 / 96, height: rect.height * 25.4 / 96,
          left: (area.left - rect.left) * 25.4 / 96, top: (area.top - rect.top) * 25.4 / 96,
          overflow: Math.max(body.scrollWidth - body.clientWidth, body.scrollHeight - body.clientHeight),
          footer: page.querySelector("[data-pageweft-footer]")?.textContent,
          background: page.ownerDocument.defaultView!.getComputedStyle(page).backgroundColor,
          footnotes: { border: noteStyle.borderTopWidth, padding: noteStyle.paddingTop } }
      }) }
    } finally { view.destroy() }
  }, input)

  it("propagates the first named child, shares adjacent names and restores ancestor/default pages", async () => {
    const result = await render({
      source: '<main class="chapter"><p id="a">A</p><div><p class="chapter" id="b">B</p>' +
        '<section class="wide"><p id="c">C</p><p style="page:auto" id="d">D</p></section>' +
        '<p id="e">E</p></div></main><p id="f">F</p>',
      css: '@page{size:100mm 130mm;margin:10mm}@page chapter{size:80mm 100mm;margin:8mm}' +
        '@page wide{size:140mm 80mm;margin:5mm}main,.chapter{page:chapter;break-inside:avoid}.wide{page:wide}p{margin:0}'
    })
    assert.deepEqual(result.pages.map(page => page.name), ["chapter", "wide", "chapter", ""])
    assert.deepEqual(result.pages.map(page => page.ids), [["a", "b"], ["c", "d"], ["e"], ["f"]])
    assert.deepEqual(result.report.diagnostics.pageGeometry.pages!.map(page => [page.width, page.height]),
      [[80, 100], [140, 80], [80, 100], [100, 130]])
    for (const [index, geometry] of result.report.diagnostics.pageGeometry.pages!.entries()) {
      assert.ok(Math.abs(result.pages[index]!.width - geometry.width) < .1)
      assert.ok(Math.abs(result.pages[index]!.left - geometry.margins.left) < .1)
    }
  })

  it("cascades selector lists, importance and physical first/left/right selectors", async () => {
    const result = await render({ source: '<section><p>A</p><p>B</p><p>C</p></section>',
      css: '@page{size:80mm 100mm;margin:10mm}@page:first{margin:1mm}' +
        '@page chapter{margin:8mm;margin-left:9mm!important}@page unused /* list */, chapter:first{margin-top:12mm;margin-left:2mm}' +
        '@page chapter:left{margin-top:20%}@page chapter:right{margin-top:15mm}' +
        '@media screen{@page chapter{margin-top:30mm}}@media print{@page chapter{size:90mm 110mm}}' +
        'section{page:chapter}p{break-after:page;margin:0}' })
    assert.equal(result.report.pageCount, 3)
    const geometries = result.report.diagnostics.pageGeometry.pages!
    assert.deepEqual(geometries.map(page => page.width), [90, 90, 90])
    assert.ok(Math.abs(geometries[1]!.margins.top - 22) < .1)
    assert.ok(Math.abs(geometries[0]!.margins.top - 12) < .1, JSON.stringify(geometries))
    assert.ok(Math.abs(geometries[2]!.margins.top - 15) < .1)
    assert.ok(geometries.every(page => Math.abs(page.margins.left - 9) < .1))
  })

  it("switches page types between block-level flex and grid siblings", async () => {
    const result = await render({ source: '<div><section class="flex">A</section><section class="grid">B</section></div>',
      css: '@page{size:90mm 110mm;margin:10mm}@page wide{size:140mm 90mm}' +
        '.flex{display:flex;page:body}.grid{display:grid;page:wide}' })
    assert.deepEqual(result.pages.map(page => page.name), ["body", "wide"])
    assert.deepEqual(result.pages.map(page => page.text), ["A", "B"])
  })

  it("preserves case and escaped identifiers and ignores names on hidden/inline content", async () => {
    const result = await render({ source: '<div hidden style="page:hidden">Hidden</div><p style="page:Chapter">A</p>' +
      '<p style="page:chapter">B<span style="page:inline">Inline</span></p><p style="page:章节">C</p>',
      css: '@page{size:90mm 110mm;margin:5mm}@page Chapter{size:100mm 120mm}' +
        '@page \\63 hapter{size:110mm 130mm}@page 章节{size:120mm 140mm}' })
    assert.deepEqual(result.pages.map(page => page.name), ["Chapter", "chapter", "章节"])
    assert.deepEqual(result.report.diagnostics.pageGeometry.pages!.map(page => page.width), [100, 110, 120])
  })

})
