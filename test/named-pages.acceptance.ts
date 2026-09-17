import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { after, before, describe, it } from "node:test"
import puppeteer, { type Browser, type Page } from "puppeteer-core"
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber } from "pdf-lib"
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

  it("prints mixed-size snapshots with matching labels, templates and bookmark targets", async () => {
    const result = await render({ source: '<div class="cover" id="cover">Cover</div><nav id="toc"></nav>' +
      '<section id="body"><h1 id="chapter">Chapter</h1><p>Body text</p></section>' +
      '<section id="appendix"><h1 id="wide">Appendix</h1><p>Wide text</p></section>',
      css: '@page{size:A5;margin:15mm}@page cover{margin:0}@page wide{size:A4 landscape;margin:20mm}' +
        '.cover{page:cover}#appendix{page:wide}[data-pageweft-footer]{justify-content:center}',
      toc: { container: "#toc" }, sections: [
        { from: "#cover", numbering: false, pageTemplate: { footer: "" } },
        { from: "#toc", numbering: { style: "lower-roman", start: 1 } },
        { from: "#body", numbering: { start: 1 } }
      ], pageTemplate: { footer: '<span data-pageweft-page></span>' } })
    assert.deepEqual(result.pages.map(page => page.name), ["cover", "", "", "wide"])
    assert.deepEqual(result.pages.map(page => page.footer ?? null), [null, "i", "1", "2"])
    const print = await browser.newPage()
    try {
      await print.setContent(result.snapshot.html)
      const { completePdf } = await nodeLibrary()
      const pdf = await PDFDocument.load(await completePdf(await print.pdf({ preferCSSPageSize: true }), result.snapshot))
      assert.equal(pdf.getPageCount(), 4)
      assert.ok(Math.abs(pdf.getPage(3).getWidth() * 25.4 / 72 - 297) < .5)
      const first = pdf.catalog.lookup(PDFName.of("Outlines"), PDFDict).lookup(PDFName.of("First"), PDFDict)
      assert.equal(first.lookup(PDFName.of("Dest"), PDFArray).get(0)?.toString(), pdf.getPage(2).ref.toString())
      const next = first.lookup(PDFName.of("Next"), PDFDict)
      assert.equal(next.lookup(PDFName.of("Dest"), PDFArray).get(0)?.toString(), pdf.getPage(3).ref.toString())
      assert.ok(pdf.catalog.has(PDFName.of("PageLabels")))
    } finally { await print.close() }
  })

  it("keeps repeated author links as separate bookmarks sharing one physical target", async () => {
    const result = await render({ source: '<nav role="doc-toc"><ol><li><a href="#chapter">First entry</a></li>' +
      '<li><a href="#chapter">Read again</a></li></ol></nav><h1 id="chapter">Chapter</h1>', toc: true })
    assert.deepEqual(result.snapshot.outline.map(entry => entry.title), ['First entry', 'Read again'])
    assert.equal(result.snapshot.targets.length, 1)
    assert.equal(result.snapshot.targets[0]!.id, 'chapter')
    const print = await browser.newPage()
    try {
      await print.setContent(result.snapshot.html)
      const { completePdf } = await nodeLibrary()
      const pdf = await PDFDocument.load(await completePdf(await print.pdf({ preferCSSPageSize: true }), result.snapshot))
      const first = pdf.catalog.lookup(PDFName.of('Outlines'), PDFDict).lookup(PDFName.of('First'), PDFDict)
      const second = first.lookup(PDFName.of('Next'), PDFDict)
      assert.equal(first.lookup(PDFName.of('Dest'), PDFArray).toString(), second.lookup(PDFName.of('Dest'), PDFArray).toString())
      assert.equal(second.has(PDFName.of('Next')), false)
    } finally { await print.close() }
  })

  it("uses physical sheet coordinates in both preview and headless PDF metadata", async () => {
    const { completePdf, renderPdf } = await nodeLibrary()
    for (const templates of [false, true]) {
      const input: PaginatedViewRequest = {
        source: '<section id="one"><h1 id="a">A</h1></section><section id="two"><h1 id="b">B</h1></section>' +
          '<section id="three"><h1 id="c">C</h1></section>',
        css: '@page{size:A5;margin:10mm}@page:first{margin-top:12mm;margin-left:13mm}' +
          '@page:left{margin-top:15mm;margin-left:16mm}@page wide:right{size:A4 landscape;margin-top:18mm;margin-left:19mm}' +
          'section{padding:3mm 4mm}#three{page:wide}h1{margin:0}',
        outline: true,
        sections: [{ from: '#one', numbering: { style: 'lower-roman' } }, { from: '#two' },
          { from: '#three', numbering: { prefix: 'A-', start: 1 } }],
        ...(templates ? { pageTemplate: { footer: '<span data-pageweft-page></span>' } } : {})
      }
      const result = await render(input)
      assert.equal(result.report.pageCount, 3)
      assert.deepEqual(result.snapshot.pageLabels!.map(label => label.label), ['i', 'ii', 'A-1'])
      const expected = [[17, 15], [20, 18], [23, 21]]
      result.snapshot.targets.forEach((target, index) => {
        assert.equal(target.page, index + 1)
        assert.ok(Math.abs(target.xMm - expected[index]![0]!) < .1)
        assert.ok(Math.abs(target.yMm - expected[index]![1]!) < .1)
      })
      assert.equal(result.snapshot.targets.length, 3)
      const print = await browser.newPage()
      try {
        await print.setContent(result.snapshot.html)
        const preview = await completePdf(await print.pdf({ preferCSSPageSize: true }), result.snapshot)
        const { source, ...settings } = input
        const headless = await renderPdf({ html: String(source), ...settings }, { executablePath: await chromiumExecutable() })
        for (const bytes of [preview, headless.bytes]) {
          const pdf = await PDFDocument.load(bytes)
          let entry = pdf.catalog.lookup(PDFName.of('Outlines'), PDFDict).lookup(PDFName.of('First'), PDFDict)
          assert.equal(pdf.getPageCount(), 3)
          for (let index = 0; index < 3; index++) {
            const sheet = pdf.getPage(index)
            assert.ok(Math.abs(sheet.getWidth() * 25.4 / 72 - (index === 2 ? 297 : 148)) < .5)
            assert.ok(Math.abs(sheet.getHeight() * 25.4 / 72 - 210) < .5)
            const dest = entry.lookup(PDFName.of('Dest'), PDFArray)
            assert.equal(dest.get(0)!.toString(), sheet.ref.toString())
            assert.ok(Math.abs(dest.lookup(2, PDFNumber).asNumber() * 25.4 / 72 - expected[index]![0]!) < .5)
            assert.ok(Math.abs((sheet.getHeight() - dest.lookup(3, PDFNumber).asNumber()) * 25.4 / 72 - expected[index]![1]!) < .5)
            if (index < 2) entry = entry.lookup(PDFName.of('Next'), PDFDict)
          }
          const labels = pdf.catalog.lookup(PDFName.of('PageLabels'), PDFDict).lookup(PDFName.of('Nums'), PDFArray)
          assert.equal(labels.size(), 6)
          assert.deepEqual([1, 3, 5].map(index => labels.lookup(index, PDFDict).get(PDFName.of('P'))!.toString()),
            ['<FEFF0069>', '<FEFF00690069>', '<FEFF0041002D0031>'])
        }
      } finally { await print.close() }
    }
  })

  it("includes author page borders in preview and headless PDF bookmark positions", async () => {
    const { completePdf, renderPdf } = await nodeLibrary()
    const expected = { x: 10 + 8 * 25.4 / 96, y: 10 + 4 * 25.4 / 96 }
    for (const templates of [false, true]) {
      const input: PaginatedViewRequest = {
        source: '<h1 id="target">Target</h1>', outline: true,
        css: '@page{size:A5;margin:10mm}h1{margin:0}section{border-left:8px solid red;border-top:4px solid red}',
        ...(templates ? { pageTemplate: { footer: 'Footer' } } : {})
      }
      const result = await render(input)
      const target = result.snapshot.targets[0]!
      assert.ok(Math.abs(target.xMm - expected.x) < .1, `bookmark x: ${target.xMm}, expected ${expected.x}`)
      assert.ok(Math.abs(target.yMm - expected.y) < .1, `bookmark y: ${target.yMm}, expected ${expected.y}`)
      const print = await browser.newPage()
      try {
        await print.setContent(result.snapshot.html)
        const preview = await completePdf(await print.pdf({ preferCSSPageSize: true }), result.snapshot)
        const { source, ...settings } = input
        const headless = await renderPdf({ html: String(source), ...settings }, { executablePath: await chromiumExecutable() })
        for (const bytes of [preview, headless.bytes]) {
          const pdf = await PDFDocument.load(bytes)
          assert.equal(pdf.getPageCount(), 1)
          const sheet = pdf.getPage(0)
          const dest = pdf.catalog.lookup(PDFName.of('Outlines'), PDFDict)
            .lookup(PDFName.of('First'), PDFDict).lookup(PDFName.of('Dest'), PDFArray)
          assert.equal(dest.get(0)!.toString(), sheet.ref.toString())
          assert.ok(Math.abs(dest.lookup(2, PDFNumber).asNumber() * 25.4 / 72 - expected.x) < .1)
          assert.ok(Math.abs((sheet.getHeight() - dest.lookup(3, PDFNumber).asNumber()) * 25.4 / 72 - expected.y) < .1)
        }
      } finally { await print.close() }
    }
  })

  it("combines a name transition with a side break and styles the inserted blank page", async () => {
    const result = await render({ source: '<p id="a">A</p><p id="b">B</p><p id="c">C</p>',
      css: '@page{size:80mm 100mm;margin:8mm}@page wide{size:140mm 80mm}' +
        '@page:blank{margin:0}#b{page:wide;break-before:right}p{margin:0}' })
    assert.deepEqual(result.report.diagnostics.blankPages, [2])
    assert.deepEqual(result.pages.map(page => page.ids), [["a"], [], ["b"], ["c"]])
    assert.deepEqual(result.pages.map(page => page.name), ["", "", "wide", ""])
    assert.equal(result.report.diagnostics.pageGeometry.pages![1]!.margins.top, 0)
    assert.equal(result.report.diagnostics.pageGeometry.pages![1]!.width, 80)
  })

  it("keeps blank pages inside the ancestor page type but outside sibling page groups", async () => {
    // Inspired by WeasyPrint test_page_groups_blank_inside / test_page_groups_blank_outside.
    for (const target of ["div", "p"]) {
      const result = await render({ source: '<div><p>One</p><p>Two</p></div>',
        css: `@page{size:100mm;margin:5mm}@page small{size:50mm}${target}{page:small}p{break-before:right}` })
      assert.deepEqual(result.report.diagnostics.pageGeometry.pages!.map(page => page.width),
        target === "div" ? [50, 50, 50] : [50, 100, 50])
    }
  })

  it("continues long lists and tables on their named pages without losing content", async () => {
    const rows = Array.from({ length: 55 }, (_, index) => `<tr><td>ROW_${index}_END</td><td>${"wide cell ".repeat(6)}</td></tr>`).join("")
    const items = Array.from({ length: 20 }, (_, index) => `<li>ITEM_${index}_END ${"continued list ".repeat(6)}</li>`).join("")
    const result = await render({ source: `<ol start="7">${items}</ol><table><thead><tr><th>HEAD</th><th>Description</th></tr></thead><tbody>${rows}</tbody></table><p id="end">END</p>`,
      css: '@page{size:90mm 100mm;margin:10mm}@page wide{size:150mm 100mm;margin:8mm}' +
        'body{font:12px/1.4 sans-serif}table{page:wide;width:100%;border-collapse:collapse}td,th{border:1px solid;padding:4px}ol{margin:0;padding-left:20px}' })
    assert.ok(result.pages.length > 5)
    assert.ok(result.pages.every(page => page.overflow <= 1))
    const text = result.pages.map(page => page.text).join("")
    for (let index = 0; index < 55; index++) assert.equal(text.split(`ROW_${index}_END`).length, 2)
    for (let index = 0; index < 20; index++) assert.equal(text.split(`ITEM_${index}_END`).length, 2)
    assert.ok(result.pages.filter(page => page.name === "wide").length >= 2)
    assert.ok(result.pages.filter(page => page.name === "wide").every(page => page.text?.includes("HEAD")))
    assert.equal(result.pages.at(-1)!.name, "")
    assert.deepEqual(result.pages.at(-1)!.ids, ["end"])
  })

  it("exports mixed-size native pages without HTML templates and rejects invalid named geometry", async () => {
    const { renderPdf } = await nodeLibrary()
    const output = await renderPdf({ html: '<p>A</p><p class="wide">B</p><p>C</p>',
      css: '@page{size:A5;margin:12mm}@page wide{size:A4 landscape;margin:20mm}.wide{page:wide}'
    }, { executablePath: await chromiumExecutable() })
    const pdf = await PDFDocument.load(output.bytes)
    assert.equal(pdf.getPageCount(), 3)
    for (const [index, expected] of [[0, 148], [1, 297], [2, 148]]) {
      assert.ok(Math.abs(pdf.getPage(index!).getWidth() * 25.4 / 72 - expected!) < .5)
    }
    await assert.rejects(render({ source: '<p style="page:bad">Invalid</p>',
      css: '@page bad{size:20mm 30mm;margin:20mm}' }), /没有有效的正文区域/)
    const covered = await render({ source: '<p style="page:cover">Cover</p>',
      css: '@page{size:A5}@page:first{margin:100mm}@page cover{margin:0}' })
    assert.equal(covered.report.pageCount, 1)
    assert.equal(covered.report.diagnostics.pageGeometry.pages![0]!.margins.left, 0)
  })

  it("scopes footnote separators to their named page while inheriting other area styles", async () => {
    const result = await render({ source: '<p>A<span class="note">Note A</span></p>' +
      '<p class="wide">B<span class="note">Note B</span></p><p>C<span class="note">Note C</span></p>',
      css: '@page{size:90mm 110mm;margin:10mm;@footnote{border-top:1px solid black;padding-top:3mm}}' +
        '@page wide{size:140mm 90mm;@footnote{border-top:3px solid red}}.wide{page:wide}.note{float:footnote}' })
    assert.deepEqual(result.pages.map(page => page.footnotes.border), ["1px", "3px", "1px"])
    assert.ok(result.pages.every(page => Math.abs(parseFloat(page.footnotes.padding) - 3 * 96 / 25.4) < .1))
    assert.equal(result.report.diagnostics.footnotes.placed, 3)
  })

  it("paints named page backgrounds and keeps footnote continuations off forced blanks", async () => {
    const result = await render({ source: '<p>A<span class="note">' + "Long footnote text. ".repeat(150) +
      '</span></p><p class="wide" id="next">B</p>',
      css: '@page{size:90mm 110mm;margin:10mm;@footnote{max-height:30%}}' +
        '@page wide{size:140mm 90mm;background-color:rgb(220,230,240)}' +
        '.wide{page:wide;break-before:right}.note{float:footnote}body{font:12px/1.4 sans-serif}' })
    assert.ok(result.report.diagnostics.footnotes.continuationCount > 0)
    assert.deepEqual(result.report.diagnostics.blankPages, [2])
    assert.equal(result.pages[1]!.text, "")
    assert.equal(result.pages[2]!.background, "rgb(220, 230, 240)")
    assert.ok(result.report.diagnostics.footnotes.pages.every(note => note.page !== 2))
  })
})
