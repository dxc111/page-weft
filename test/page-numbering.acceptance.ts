import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { after, before, describe, it } from "node:test"
import puppeteer, { type Browser, type Page } from "puppeteer-core"
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName } from "pdf-lib"
import { chromiumExecutable } from "./support/chromium.js"
import { nodeLibrary } from "./support/library.js"

describe("logical page numbering", () => {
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
    await page.goto("http://localhost/numbering")
  })
  after(async () => { await browser?.close() })

  it("numbers a document without sections and ignores stale source markers", async () => {
    const result = await page.evaluate(async () => {
      const entry = "/browser.js"
      const { PaginatedView } = await import(entry) as typeof import("../src/index.js")
      const view = new PaginatedView(document.querySelector("#preview")!)
      try {
        const rendered = await view.render({ source: '<h1 data-pageweft-section-start="1">A</h1><h1 style="break-before:page">B</h1>',
          numbering: { start: 9, style: 'lower-roman', prefix: 'R-' },
          pageTemplate: { footer: '<span data-pageweft-page></span>/<span data-pageweft-section-pages></span>' } })
        return { labels: rendered.report.pageLabels!, footers: rendered.pages.map(page => page.querySelector('[data-pageweft-footer]')!.textContent) }
      } finally { view.destroy() }
    })
    assert.deepEqual(result.labels.map(label => [label.label, label.section, label.sectionPages]), [['R-ix', 0, 2], ['R-x', 0, 2]])
    assert.deepEqual(result.footers, ['R-ix/2', 'R-x/2'])
  })

  it("shares section labels between TOC, hidden folios, snapshots and PDF destinations", async () => {
    const result = await page.evaluate(async () => {
      const entry = "/browser.js"
      const { PaginatedView } = await import(entry) as typeof import("../src/index.js")
      const view = new PaginatedView(document.querySelector("#preview")!)
      try {
        const rendered = await view.render({
          source: '<div id="cover">Cover</div>\n<nav id="toc"></nav>\n<h1 id="preface">Preface</h1>\n<h1 id="body">Chapter</h1><p id="next">Body continuation</p><h1 id="appendix">Appendix</h1>',
          format: "A5", marginMm: 15, toc: { container: "#toc" },
          css: '#preface,#next{break-before:page}',
          pageTemplate: { header: "HEADER", footer: '<span data-pageweft-page></span>' },
          sections: [
            { from: "#cover", numbering: false, pageTemplate: { header: "", footer: "" } },
            { from: "#toc", numbering: { style: "lower-roman", start: 1 }, pageTemplate: { footer: "" } },
            { from: "#body", numbering: { start: 1 }, pageTemplate: { firstPage: { footer: "" } } },
            { from: "#appendix", numbering: { start: 1, prefix: "A-" } }
          ]
        })
        const doc = rendered.frame.contentDocument!
        return { snapshot: rendered.printDocument, labels: rendered.report.pageLabels,
          toc: rendered.report.toc!.entries.map(item => [item.id, item.page, item.pageLabel]),
          printed: [...doc.querySelectorAll("[data-pageweft-page-number]")].map(node => node.textContent),
          footers: [...doc.querySelectorAll(".h2p-page")].map(node => node.querySelector("[data-pageweft-footer]")?.textContent ?? null) }
      } finally { view.destroy() }
    })
    assert.deepEqual(result.toc, [["preface", 3, "ii"], ["body", 4, "1"], ["appendix", 6, "A-1"]])
    assert.deepEqual(result.printed, ["ii", "1", "A-1"])
    assert.deepEqual(result.footers, [null, null, null, null, "2", "A-1"])
    assert.deepEqual(result.labels?.map(item => item.label), ["", "i", "ii", "1", "2", "A-1"])
    assert.deepEqual(result.snapshot.pageLabels, result.labels)
    const print = await browser.newPage()
    try {
      await print.setContent(result.snapshot.html)
      const { completePdf } = await nodeLibrary()
      const pdf = await PDFDocument.load(await completePdf(await print.pdf({ preferCSSPageSize: true }), result.snapshot))
      const labels = pdf.catalog.lookup(PDFName.of("PageLabels"), PDFDict).lookup(PDFName.of("Nums"), PDFArray)
      assert.equal(labels.lookup(7, PDFDict).lookup(PDFName.of("P"), PDFHexString).decodeText(), "1")
      const root = pdf.catalog.lookup(PDFName.of("Outlines"), PDFDict)
      const first = root.lookup(PDFName.of("First"), PDFDict)
      assert.equal(first.lookup(PDFName.of("Dest"), PDFArray).get(0)?.toString(), pdf.getPage(2).ref.toString())
    } finally { await print.close() }
  })

  it("writes labels without a TOC or outline and continues numbering across excluded pages", async () => {
    const { renderPdf } = await nodeLibrary()
    const result = await renderPdf({
      html: '<h1 id="a">A</h1><div id="skip">Unnumbered</div><h1 id="b">B</h1>',
      format: "A5", marginMm: 15, outline: false,
      sections: [
        { from: "#a", numbering: { style: "upper-roman", start: 9 } },
        { from: "#skip", numbering: false },
        { from: "#b", numbering: { style: "upper-roman" } }
      ],
      pageTemplate: { footer: '<span data-pageweft-page></span>' }
    }, { executablePath: await chromiumExecutable() })
    assert.deepEqual(result.report.pageLabels?.map(item => item.label), ["IX", "", "X"])
    const pdf = await PDFDocument.load(result.bytes)
    assert.equal(pdf.getPageCount(), 3)
    assert.equal(pdf.catalog.has(PDFName.of("Outlines")), false)
    assert.ok(pdf.catalog.has(PDFName.of("PageLabels")))
  })

  it("converges a multi-page directory using wide Roman folios and keeps body restarts stable", async () => {
    const results = await page.evaluate(async () => {
      const entry = "/browser.js"
      const { PaginatedView } = await import(entry) as typeof import("../src/index.js")
      const view = new PaginatedView(document.querySelector("#preview")!)
      try {
        const reports = []
        for (const width of [64, 160]) {
          const rendered = await view.render({
            source: '<div id="cover">Cover</div><nav id="toc"></nav>' +
              Array.from({ length: 25 }, (_, n) => `<section class="chapter" id="chapter${n}"><h1>AB</h1></section>`).join(''),
            toc: { container: '#toc' },
            sections: [{ from: '#cover', numbering: false },
              { from: '#toc', numbering: { style: 'lower-roman', start: 1 } },
              { from: '#chapter0', numbering: { style: 'lower-roman', start: 88 } }],
            css: `@page{size:80mm 70mm;margin:8mm}body{font:16px/20px monospace}#toc{width:${width}px}.chapter{break-before:page}`
          })
          const doc = rendered.frame.contentDocument!
          reports.push({ toc: rendered.report.toc!, labels: rendered.report.pageLabels!,
            slots: [...doc.querySelectorAll('[data-pageweft-page-number]')].map(node => node.textContent) })
        }
        return reports
      } finally { view.destroy() }
    })
    assert.ok(results[0]!.toc.entries[0]!.page > results[1]!.toc.entries[0]!.page)
    for (const { toc, labels, slots } of results) {
      assert.ok(toc.passes >= 2)
      assert.equal(toc.entries[0]!.pageLabel, 'lxxxviii')
      assert.equal(toc.entries.at(-1)!.pageLabel, 'cxii')
      assert.deepEqual(slots, toc.entries.map(entry => labels[entry.page - 1]!.label))
    }
  })

  it("rejects ambiguous, invisible, out-of-order and inline section boundaries", async () => {
    const errors = await page.evaluate(async () => {
      const entry = "/browser.js"
      const { PaginatedView } = await import(entry) as typeof import("../src/index.js")
      const view = new PaginatedView(document.querySelector("#preview")!)
      try {
        const errors = []
        for (const selectors of [['.missing'], ['p'], ['#hidden'], ['#b', '#a'], ['span'], ['[']]) {
          try {
            await view.render({ source: '<p id="a">A<span>Inline</span></p><p id="b">B</p><div hidden id="hidden">Hidden</div>',
              sections: selectors.map(from => ({ from })) })
            errors.push('accepted')
          } catch (error) { errors.push(String(error)) }
        }
        return errors
      } finally { view.destroy() }
    })
    assert.ok(errors.every(error => error.includes('sections:')), errors.join('\n'))
  })
})
