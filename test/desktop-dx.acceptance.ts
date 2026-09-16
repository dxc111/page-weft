import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { before, after, describe, it } from "node:test"
import puppeteer, { type Browser, type Page } from "puppeteer-core"
import { chromiumExecutable } from "./support/chromium.js"
import { nodeLibrary } from "./support/library.js"
import { PDFDict, PDFDocument, PDFHexString, PDFName } from "pdf-lib"

describe("desktop document contract", () => {
  let browser: Browser
  let page: Page
  before(async () => {
    browser = await puppeteer.launch({ executablePath: await chromiumExecutable(), headless: true })
    page = await browser.newPage()
    const bundle = await readFile("dist/index.js", "utf8")
    await page.setRequestInterception(true)
    page.on("request", (request) => request.respond(request.url().endsWith("browser.js")
      ? { contentType: "text/javascript", body: bundle }
      : { contentType: "text/html", body: '<!doctype html><div id="preview"></div>' }))
    await page.goto("http://localhost/desktop-dx")
  })
  after(async () => { await browser?.close() })

  it("continues with failed template images in warning mode and rejects them in strict mode", async () => {
    const result = await page.evaluate(async () => {
      const entry = "/browser.js"
      const { PaginatedView } = await import(entry) as typeof import("../src/index.js")
      const view = new PaginatedView(document.querySelector("#preview")!)
      const warnings: { warnings: ReadonlyArray<string>; count: number; body: boolean; code?: string }[] = []
      try {
        for (const position of ["header", "footer"] as const) {
          const request = { source: "<p>Body survives</p>", pageTemplate: {
            [position]: '<img style="width:8mm;height:8mm" src="data:image/png;base64,broken">'
          } }
          const rendered = await view.render({ ...request, resourceMode: "warn" })
          warnings.push({ warnings: rendered.report.warnings, count: rendered.report.diagnostics.warningCount, body: rendered.printDocument.html.includes("Body survives") })
          try { await view.render({ ...request, resourceMode: "error" }) }
          catch (error) { warnings.at(-1)!.code = (error as { code: string }).code }
        }
        return warnings
      } finally { view.destroy() }
    })
    for (const entry of result) {
      assert.equal(entry.body, true)
      assert.equal(entry.count, entry.warnings.length)
      assert.ok(entry.warnings.some(warning => warning.includes("图片加载失败")))
      assert.equal(entry.code, "RESOURCE_FAILED")
    }
  })

  it("adds template warnings to the full count when body warnings are truncated", async () => {
    const result = await page.evaluate(async () => {
      const entry = "/browser.js"
      const { PaginatedView } = await import(entry) as typeof import("../src/index.js")
      const view = new PaginatedView(document.querySelector("#preview")!)
      try {
        const rendered = await view.render({
          source: Array.from({ length: 105 }, (_, i) => `<img style="width:1px;height:1px" src="data:image/png;base64,broken${i}">`).join(""),
          resourceMode: "warn", outline: false,
          pageTemplate: { header: '<img style="width:8mm;height:8mm" src="data:image/png;base64,broken">' }
        })
        return { count: rendered.report.diagnostics.warningCount, displayed: rendered.report.warnings.length }
      } finally { view.destroy() }
    })
    assert.equal(result.count, 106)
    assert.equal(result.displayed, 101)
  })

  it("preserves Canvas pixels, live controls and document context through TOC passes", async () => {
    const result = await page.evaluate(async () => {
      const entry = "/browser.js"
      const { PaginatedView } = await import(entry) as typeof import("../src/index.js")
      const view = new PaginatedView(document.querySelector("#preview")!)
      try {
        const source = document.createElement("div")
        source.innerHTML = '<canvas width="40" height="40"></canvas><input><textarea></textarea><select><option>A</option><option>B</option></select>'
        const canvas = source.querySelector("canvas")!
        const context = canvas.getContext("2d")!
        context.fillStyle = "red"; context.fillRect(0, 0, 40, 40)
        source.querySelector("input")!.value = "current"
        source.querySelector("textarea")!.value = "edited"
        source.querySelector("select")!.value = "B"
        const first = await view.render({ source })
        const document1 = first.frame.contentDocument!
        const image = document1.querySelector<HTMLImageElement>("[data-pageweft-canvas]")!
        context.clearRect(0, 0, 40, 40); context.drawImage(image, 0, 0)
        const pixel = [...context.getImageData(0, 0, 1, 1).data]
        const values = [document1.querySelector("input")!.value, document1.querySelector("textarea")!.value,
          document1.querySelector("select")!.value]
        const second = await view.render({ source: '<html lang="zh" dir="rtl"><head><style>body.paper h1{color:rgb(255,0,0)}</style></head><body class="paper"><h1>Title</h1><canvas width="40" height="40"></canvas><script>const c=document.querySelector("canvas").getContext("2d");c.fillStyle="red";c.fillRect(0,0,40,40)</script></body></html>', toc: true }, { scripts: { enabled: true } })
        const document2 = second.frame.contentDocument!
        const scriptImage = document2.querySelector<HTMLImageElement>("[data-pageweft-canvas]")!
        context.clearRect(0, 0, 40, 40); context.drawImage(scriptImage, 0, 0)
        return { pixel, values, scriptPixel: [...context.getImageData(0, 0, 1, 1).data],
          lang: document2.documentElement.lang, dir: document2.documentElement.dir,
          color: second.frame.contentWindow!.getComputedStyle(document2.querySelector("h1")!).color,
          warnings: second.report.warnings }
      } finally { view.destroy() }
    })
    assert.deepEqual(result, { pixel: [255, 0, 0, 255], scriptPixel: [255, 0, 0, 255], values: ["current", "edited", "B"],
      lang: "zh", dir: "rtl", color: "rgb(255, 0, 0)", warnings: [] })
  })

  it("keeps headings and captions with adjacent content, with forced breaks taking precedence", async () => {
    const result = await page.evaluate(async () => {
      const entry = "/browser.js"
      const { PaginatedView } = await import(entry) as typeof import("../src/index.js")
      const view = new PaginatedView(document.querySelector("#preview")!)
      try {
        const locations = []
        for (const constraint of ["h2{break-after:avoid}", "p{break-before:avoid-page}", "h2{break-after:avoid}p{break-before:page}"]) {
          const rendered = await view.render({ source: '<section><div style="height:145mm"></div><h2 id="h">Title</h2><p id="p">Paragraph</p></section>',
            css: `@page{size:A5;margin:20mm}h2{margin:0;height:15mm}p{margin:0;height:20mm}${constraint}` })
          const doc = rendered.frame.contentDocument!
          locations.push(["h", "p"].map((id) => doc.getElementById(id)!.closest<HTMLElement>(".h2p-page")!.dataset.pageNumber))
        }
        return locations
      } finally { view.destroy() }
    })
    assert.deepEqual(result, [["2", "2"], ["2", "2"], ["1", "2"]])
  })

  it("honors nested forced breaks even when the whole wrapper fits one page", async () => {
    const locations = await page.evaluate(async () => {
      const entry = "/browser.js"
      const { PaginatedView } = await import(entry) as typeof import("../src/index.js")
      const view = new PaginatedView(document.querySelector("#preview")!)
      try {
        const results = []
        for (const inside of ["auto", "avoid"]) {
          const result = await view.render({
            source: '<div><article><p id="first">First</p><p id="second">Second</p></article></div>',
            css: `article{break-inside:${inside}} #second{break-before:right}`, outline: false,
          })
          results.push(["first", "second"].map(id => result.frame.contentDocument!
            .getElementById(id)!.closest<HTMLElement>(".h2p-page")!.dataset.pageNumber))
        }
        return results
      } finally { view.destroy() }
    })
    assert.deepEqual(locations, [["1", "3"], ["1", "3"]])
  })

  it("preserves recto and verso section starts alongside logical numbering", async () => {
    const locations = await page.evaluate(async () => {
      const entry = '/browser.js'
      const { PaginatedView } = await import(entry) as typeof import('../src/index.js')
      const view = new PaginatedView(document.querySelector('#preview')!)
      try {
        const results = []
        for (const side of ['right', 'recto', 'left', 'verso', 'auto']) {
          const rendered = await view.render({ source: '<p>Cover</p><section id="one"><h1>First</h1></section><section id="two"><h1>Second</h1></section>',
            css: `section{break-before:${side}}`, numbering: false,
            sections: [{ from: '#one', numbering: { start: 1 } }, { from: '#two' }] })
          results.push(['one', 'two'].map(id => Number(rendered.frame.contentDocument!.getElementById(id)!.closest<HTMLElement>('.h2p-page')!.dataset.pageNumber)))
        }
        return results
      } finally { view.destroy() }
    })
    assert.deepEqual(locations, [[3, 5], [3, 5], [2, 4], [2, 4], [2, 3]])
  })

  it("prints the frozen preview after disposal with logo, page numbers and independent project bookmarks", async () => {
    const snapshot = await page.evaluate(async () => {
      const entry = "/browser.js"
      const { PaginatedView } = await import(entry) as typeof import("../src/index.js")
      const view = new PaginatedView(document.querySelector("#preview")!)
      try {
        const logo = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="red"/></svg>')
        const rendered = await view.render({ format: "A5", marginMm: 20,
          source: '<section data-title="Project" data-level="1"><h1>First</h1><p>BODY_ONE</p></section><section data-title="Child" data-level="7"><h2>Second</h2><p>BODY_TWO</p></section>',
          css: 'section[data-level]{break-after:page}[data-pageweft-footer]{justify-content:center;gap:3mm;--pageweft-page-number-style:upper-roman}',
          outline: { selector: "[data-level]", titleAttribute: "data-title", levelAttribute: "data-level" },
          pageTemplate: { header: `<img src="${logo}" style="width:8mm;height:8mm"><svg style="width:8mm;height:8mm" viewBox="0 0 20 20"><defs><linearGradient id="gradient"><stop stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient></defs><rect width="20" height="20" fill="url(#gradient)"/></svg><span>LOGO_HEADER</span>`,
            footer: '<span data-pageweft-page></span><span>/</span><span data-pageweft-pages></span>' } })
        const document = rendered.frame.contentDocument!
        const before = { headers: document.querySelectorAll("[data-pageweft-header]").length,
          footers: document.querySelectorAll("[data-pageweft-footer]").length,
          hasToc: Boolean(document.querySelector("[data-pageweft-toc]")), outline: rendered.report.outline,
          svgTargets: [...document.querySelectorAll("svg rect[fill]")].map((node) => {
            const target = node.getAttribute("fill")!.slice(5, -1)
            return { target, exists: Boolean(document.getElementById(target)) }
          }) }
        return { print: rendered.printDocument, before }
      } finally { view.destroy() }
    })
    assert.equal(snapshot.before.headers, 2)
    assert.equal(snapshot.before.footers, 2)
    assert.equal(snapshot.before.hasToc, false)
    assert.equal(snapshot.before.svgTargets.length, 2)
    assert.ok(snapshot.before.svgTargets.every(({ exists }) => exists))
    assert.equal(new Set(snapshot.before.svgTargets.map(({ target }) => target)).size, 2)
    assert.deepEqual(snapshot.before.outline?.map((item) => [item.title, item.children[0]?.title]), [["Project", "Child"]])
    assert.equal(snapshot.print.html.includes("data-h2p-paginated-view"), false)
    const printPage = await browser.newPage()
    try {
      await printPage.setContent(snapshot.print.html)
      await printPage.emulateMediaType("print")
      await printPage.evaluate(async () => {
        await document.fonts.ready
        await Promise.all([...document.images].map((image) => image.decode()))
      })
      // Inspect generated counter text, not just the presence of footer elements.
      await printPage.evaluate(() => document.querySelectorAll("[data-pageweft-footer]")
        .forEach((node) => node.removeAttribute("aria-hidden")))
      const session = await printPage.createCDPSession()
      const tree = await session.send("Accessibility.getFullAXTree")
      const counterText = tree.nodes.filter((node) => node.role?.value === "StaticText").map((node) => node.name?.value)
      assert.ok(counterText.includes("I") && counterText.includes("II"), JSON.stringify(counterText))
      assert.equal(counterText.includes("0"), false)
      await session.detach()
      const bytes = await printPage.pdf({ preferCSSPageSize: true, printBackground: true })
      const { completePdf, PageweftError } = await nodeLibrary()
      const finalized = await completePdf(bytes, snapshot.print)
      const pdf = await PDFDocument.load(finalized)
      assert.equal(pdf.getPageCount(), 2)
      const root = pdf.catalog.lookup(PDFName.of("Outlines"), PDFDict)
      const first = root.lookup(PDFName.of("First"), PDFDict)
      assert.equal(first.lookup(PDFName.of("Title"), PDFHexString).decodeText(), "Project")
      assert.equal(first.lookup(PDFName.of("First"), PDFDict).lookup(PDFName.of("Title"), PDFHexString).decodeText(), "Child")
      await assert.rejects(completePdf(bytes, { ...snapshot.print, pageCount: 3,
        pageSizes: [...snapshot.print.pageSizes!, snapshot.print.pageSizes![0]!] }),
        (error) => error instanceof PageweftError && error.code === "RENDER_FAILED")
    } finally { await printPage.close() }
  })

  it("reports unreadable content and failed resources with public errors while retaining the previous preview", async () => {
    const result = await page.evaluate(async () => {
      const entry = "/browser.js"
      const { PaginatedView, PageweftError } = await import(entry) as typeof import("../src/index.js")
      const view = new PaginatedView(document.querySelector("#preview")!)
      try {
        const first = await view.render({ source: "<p>Retain me</p>" })
        const errors = []
        for (const request of [
          { source: '<svg width="2000" height="2000"></svg>', oversizeMode: "error" as const },
          { source: '<svg width="2000" height="2000"></svg>', minScale: .8 },
          { source: '<img src="data:image/png;base64,broken">', resourceMode: "error" as const },
          { source: '<link rel="stylesheet" href="missing.css"><p>Body</p>', resourceMode: "error" as const },
          { source: '<p>Body</p>', css: '@import "missing.css";', resourceMode: "error" as const },
          { source: '<p>Body</p>', pageTemplate: { header: '<div style="height:200mm">Too tall</div>' } }
        ]) {
          try { await view.render(request) }
          catch (error) { errors.push(error instanceof PageweftError ? error.code : "unknown") }
        }
        return { errors, retained: first.frame.isConnected, frames: document.querySelectorAll("iframe").length }
      } finally { view.destroy() }
    })
    assert.deepEqual(result, { errors: ["CONTENT_OVERSIZE", "CONTENT_OVERSIZE", "RESOURCE_FAILED", "RESOURCE_FAILED", "RESOURCE_FAILED", "CONTENT_OVERSIZE"],
      retained: true, frames: 1 })
  })

  it("prints the default template with TOC links and print-media styles intact", async () => {
    const snapshot = await page.evaluate(async () => {
      const entry = "/browser.js"
      const { PaginatedView } = await import(entry) as typeof import("../src/index.js")
      const view = new PaginatedView(document.querySelector("#preview")!)
      try {
        const result = await view.render({ source: '<h1 id="target">Title</h1><p>Body</p>', toc: true,
          css: '@page{size:A5;margin:15mm}@media screen{h1{height:500mm}}@media print{h1{height:20mm}}' })
        return result.printDocument
      } finally { view.destroy() }
    })
    const printPage = await browser.newPage()
    try {
      await printPage.goto(`data:text/html;charset=utf-8,${encodeURIComponent(snapshot.html)}`)
      await printPage.emulateMediaType("print")
      const bytes = await printPage.pdf({ preferCSSPageSize: true })
      const { completePdf } = await nodeLibrary()
      const pdf = await PDFDocument.load(await completePdf(bytes, snapshot))
      assert.equal(pdf.getPageCount(), 2)
      assert.ok(pdf.catalog.has(PDFName.of("Dests")), "printed TOC must retain internal destinations")
    } finally { await printPage.close() }
  })

  it("splits tall text cells without shrinking, dropping text or repeating source IDs", async () => {
    const result = await page.evaluate(async () => {
      const entry = "/browser.js"
      const { PaginatedView } = await import(entry) as typeof import("../src/index.js")
      const view = new PaginatedView(document.querySelector("#preview")!)
      try {
        const content = "中文🧑‍💻 cell content ".repeat(220)
        const rendered = await view.render({ format: "A5", marginMm: 20, oversizeMode: "error",
          source: `<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr id="row"><td id="short">Short</td><td id="long"><strong>${content}</strong></td></tr><tr><td>END_A</td><td>END_B</td></tr></tbody><tfoot><tr><td colspan="2">Footer</td></tr></tfoot></table>`,
          css: 'table{width:100%;table-layout:fixed;border-collapse:collapse}td,th{border:1px solid;padding:2mm;font:14px/20px sans-serif;overflow-wrap:anywhere}' })
        const doc = rendered.frame.contentDocument!
        const ids = [...doc.querySelectorAll("[id]")].map((node) => node.id)
        return { pages: rendered.pageCount,
          text: [...doc.querySelectorAll("tbody")].map((body) => body.textContent).join(""),
          expected: `Short${content}END_AEND_B`, idsUnique: new Set(ids).size === ids.length,
          footerCount: doc.querySelectorAll("tfoot").length,
          overflow: rendered.report.diagnostics.pageOverflow.count, warnings: rendered.report.warnings }
      } finally { view.destroy() }
    })
    assert.ok(result.pages > 2)
    assert.equal(result.text, result.expected)
    assert.equal(result.idsUnique, true)
    assert.equal(result.footerCount, 1)
    assert.equal(result.overflow, 0)
    assert.deepEqual(result.warnings, [])
  })
})
