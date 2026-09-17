import assert from "node:assert/strict"
import { readFile, mkdir, writeFile } from "node:fs/promises"
import { after, before, describe, it } from "node:test"
import puppeteer, { type Browser, type Page } from "puppeteer-core"
import { PDFDocument } from "pdf-lib"
import { build } from "esbuild"
import { normalizeRenderRequest, type RenderInput } from "../src/contract.js"
import type { PaginatedViewRequest } from "../src/index.js"
import { chromiumExecutable } from "./support/chromium.js"
import { nodeLibrary } from "./support/library.js"

for (const layout of ["flex", "padding"] as const) describe(`anchored annotations alongside footnotes (${layout})`, () => {
  let browser: Browser, page: Page
  let coreBundle: string
  before(async () => {
    coreBundle = (await build({ entryPoints: ["src/browser/pagination/paginator.ts"], bundle: true,
      format: "esm", platform: "browser", write: false })).outputFiles[0]!.text
    browser = await puppeteer.launch({ executablePath: await chromiumExecutable(), headless: true })
    page = await browser.newPage()
    const bundle = await readFile("dist/index.js", "utf8")
    await page.setRequestInterception(true)
    page.on("request", request => request.respond(request.url().endsWith("browser.js")
      ? { contentType: "text/javascript", body: bundle }
      : { contentType: "text/html", body: '<!doctype html><div id="preview"></div>' }))
    await page.goto("http://localhost/annotations")
  })
  after(async () => { await browser?.close() })

  const render = (input: PaginatedViewRequest) => page.evaluate(async input => {
    const entry = "/browser.js"
    const { PaginatedView } = await import(entry) as typeof import("../src/index.js")
    const view = new PaginatedView(document.querySelector("#preview")!)
    try {
      const result = await view.render(input)
      return { report: result.report, snapshot: result.printDocument, pages: result.pages.map(sheet => ({
        blank: sheet.dataset.pageBlank === "true",
        body: sheet.querySelector(".h2p-page-body")!.textContent,
        cardWidths: [...sheet.querySelectorAll<HTMLElement>('.cards > .card')].map(node => node.getBoundingClientRect().width),
        bodyWidth: sheet.querySelector(".h2p-page-body")!.getBoundingClientRect().width,
        bodyRight: sheet.querySelector(".h2p-page-body")!.getBoundingClientRect().right,
        column: (() => {
          const area = sheet.querySelector<HTMLElement>(".h2p-annotations")
          return area ? { className: area.className, hidden: area.hidden, fontSize: getComputedStyle(area).fontSize, color: getComputedStyle(area).color } : null
        })(),
        ids: [...sheet.querySelectorAll("[id]")].map(node => node.id),
        footnotes: [...sheet.querySelectorAll<HTMLElement>(".h2p-footnote")].map(node => ({
          id: node.dataset.h2pFootnoteId, text: node.querySelector(".h2p-footnote-body")!.textContent,
          right: node.getBoundingClientRect().right
        })),
        notes: [...sheet.querySelectorAll<HTMLElement>(".h2p-annotation")].map(node => ({
          id: node.dataset.annotationId!, text: node.querySelector(".h2p-annotation-body")!.textContent!,
          top: node.getBoundingClientRect().top, bottom: node.getBoundingClientRect().bottom,
          left: node.getBoundingClientRect().left, right: node.getBoundingClientRect().right,
          overflowWidth: node.scrollWidth - node.clientWidth,
          areaTop: node.parentElement!.getBoundingClientRect().top,
          areaBottom: node.parentElement!.getBoundingClientRect().bottom,
          areaRight: node.parentElement!.getBoundingClientRect().right
        }))
      })) }
    } finally { view.destroy() }
  }, input)

  const css = "@page{size:110mm 130mm;margin:10mm}body{font:12px/1.5 sans-serif}p{margin:0 0 12px}.comment{font:10px/1.4 sans-serif}"
  const annotations = { layout, widthMm: 25, gapMm: 5, noteGapMm: 2 }
  it("does not split fitting text because cloned inline decoration overhangs", async () => {
    const text = '布什把 Memex 描绘成一个书桌，其中能够存放很多微缩胶卷，通过一套电子和机械装置，人们可以非常方便地将文件、照片、笔记等信息存储到微缩胶片中，并且可以很方便地索引、查看这些信息。更特别的是，人们还可以用一种线性序列重新组织这些信息，将它们形成一个<strong>信息脉络</strong>( <mark><span style="font-size:14pt">Associative Trail )，用来模拟人类大脑的工作模式：存储和读取大量的信息，并再通过某种线索将它们组织起来。</span></mark>'
    const source = `<p><span data-pageweft-annotation-ref="note">Anchor</span></p><p>${text}</p><aside id="note" data-pageweft-annotation>Note</aside>`
    const styles = '@page{size:A4;margin:18mm 20mm 20mm}body{font:16px/24px "Asian Font","Latin Font"}p{margin:0;padding-left:1px;box-sizing:border-box;white-space:pre-wrap;overflow-wrap:break-word}mark{padding:3.2px;-webkit-box-decoration-break:clone;box-decoration-break:clone}'
    for (const reserveEmptyColumn of [true, false]) {
      const result = await render({ source, css: styles,
        annotations: { layout, reserveEmptyColumn, excludeEmptyColumnClassName: "full-width" } })
      assert.equal(result.pages.length, 1, "inline background padding must not split a short paragraph")
      assert.match(result.pages[0]!.body!, /将它们组织起来。/)
    }
    const overflow = await render({ source, css: styles + 'p{white-space:nowrap}', annotations: { layout } })
    assert(overflow.pages.length > 1, "actual text overflow must still reject a trial")
  })
  const probe = async (input: RenderInput, maxOperations = 1_000_000) => {
    const isolated = await browser.newPage()
    try {
      await isolated.setContent("<!doctype html><html><head></head><body></body></html>")
      return await isolated.evaluate(async ({ bundle, request, maxOperations }) => {
        const url = URL.createObjectURL(new Blob([bundle], { type: "text/javascript" }))
        const { paginate } = await import(url) as typeof import("../src/browser/pagination/paginator.js")
        URL.revokeObjectURL(url)
        let sourceItemReads = 0, noteReads = 0, measuredCharacters = 0
        const rect = Element.prototype.getBoundingClientRect
        Element.prototype.getBoundingClientRect = { getBoundingClientRect(this: Element) {
          if (this.classList.contains("card") && this.closest(".h2p-source")) sourceItemReads++
          if (this.classList.contains("h2p-annotation") && !this.hasAttribute("data-annotation-top")) {
            noteReads++
            measuredCharacters += this.textContent?.length ?? 0
          }
          return rect.call(this)
        } }.getBoundingClientRect
        const yieldedPages: number[] = []
        try {
          const report = await paginate(request, { limits: { maxOperations }, scheduler: {
            budget: { maxMilliseconds: 12, maxOperations: 128 },
            async yieldControl() {
              yieldedPages.push(Number(document.querySelector<HTMLElement>(".h2p-page")?.dataset.pageNumber))
              await new Promise<void>(resolve => setTimeout(resolve, 0))
            }
          } })
          return { sourceItemReads, noteReads, measuredCharacters, yieldedPages, report,
            text: [...document.querySelectorAll(".h2p-annotation-body")].map(node => node.textContent).join("") }
        } finally { Element.prototype.getBoundingClientRect = rect }
      }, { bundle: coreBundle, request: normalizeRenderRequest(input), maxOperations })
    } finally { await isolated.close() }
  }
  const assertLayout = (result: Awaited<ReturnType<typeof render>>) => {
    const ids = result.pages.flatMap(sheet => sheet.ids)
    assert.equal(ids.length, new Set(ids).size, "output ids are unique")
    for (const sheet of result.pages) for (const [index, note] of sheet.notes.entries()) {
      assert.ok(note.top >= note.areaTop - 1 && note.bottom <= note.areaBottom + 1, JSON.stringify(note))
      assert.ok(note.right <= note.areaRight + 1, JSON.stringify(note))
      assert.ok(note.overflowWidth <= 1, JSON.stringify(note))
      if (index > 0) assert.ok(note.top >= sheet.notes[index - 1]!.bottom + 2 * 96 / 25.4 - 1)
      assert.ok(sheet.footnotes.every(footnote => footnote.right < note.left))
    }
    assert.equal(result.report.diagnostics.pageOverflow.count, 0)
  }

  it("selects the requested layout while retaining the default flex output", async () => {
    const source = '<p data-pageweft-annotation-ref="c">Anchor</p><aside id="c" data-pageweft-annotation>Comment.</aside>'
    const defaults = { widthMm: 25, gapMm: 5, noteGapMm: 2 }
    const baseline = await render({ source, css, annotations: defaults })
    const selected = await render({ source, css, annotations })
    assert.deepEqual(selected.pages, baseline.pages)
    assert.match(baseline.snapshot.html, /class="h2p-main-flow"/)
    assert.equal(selected.snapshot.html.includes('class="h2p-main-flow"'), layout === "flex")
    assertLayout(selected)
    if (layout === "padding") {
      const rtl = await render({ source, css: css + "body{direction:rtl}", annotations })
      assert.ok(rtl.pages[0]!.notes[0]!.left > rtl.pages[0]!.bodyRight)
      assertLayout(rtl)
    }
  })

  it("keeps footnotes independent and aligns sparse comments with their source lines", async () => {
    const result = await render({ source: '<p style="margin-top:40px"><span data-pageweft-annotation-ref="c1">First anchor</span>' +
      '<a role="doc-noteref" href="#f1">1</a></p><p style="margin-top:80px"><span data-pageweft-annotation-ref="c2">Second anchor</span></p>' +
      '<aside id="c1" class="comment" data-pageweft-annotation>First comment.</aside>' +
      '<aside id="c2" class="comment" data-pageweft-annotation>Second comment.</aside>' +
      '<aside id="f1" role="doc-footnote">Independent footnote.</aside>', css, annotations })
    assert.equal(result.report.pageCount, 1)
    assert.equal(result.report.diagnostics.footnotes.placed, 1)
    assert.equal(result.report.diagnostics.annotations!.placed, 2)
    assert.ok(result.report.diagnostics.annotations!.pages.every(note => Math.abs(note.top - note.anchorY) < 1))
    assertLayout(result)
  })

  it("keeps dense comments complete when trials move anchors to later pages", async () => {
    const texts = Array.from({ length: 12 }, (_, index) => `Comment ${index}: ` + "An observation with context. ".repeat(8))
    const source = texts.map((text, index) => `<p><span data-pageweft-annotation-ref="c${index}">Anchor ${index}</span></p>` +
      `<aside id="c${index}" class="comment" data-pageweft-annotation>${text}</aside>`).join("")
    const result = await render({ source, css, annotations })
    assert.ok(result.report.pageCount > 1)
    assert.equal(result.report.diagnostics.annotations!.placed, texts.length)
    texts.forEach((text, index) => {
      assert.equal(result.pages.flatMap(sheet => sheet.notes).filter(note => note.id === `c${index}`).map(note => note.text).join(""), text)
    })
    assertLayout(result)
  })

  it("reserves only annotated pages and applies custom column classes before measuring", async () => {
    const source = '<section><p>Full width opening.</p></section>' +
      '<section style="break-before:page"><p data-pageweft-annotation-ref="c">Annotated page.</p></section>' +
      '<section style="break-before:page"><p data-pageweft-annotation-ref="c">Repeated reference.</p><span hidden data-pageweft-annotation-ref="hidden"></span></section>' +
      '<aside id="c" data-pageweft-annotation>Custom comment.</aside><aside id="hidden" data-pageweft-annotation>Hidden comment.</aside>'
    const result = await render({ source, css: css + '.review-notes{font-size:15px;line-height:1.8;color:rgb(90,40,20)}',
      annotations: { ...annotations, reserveEmptyColumn: false, className: ' review-notes\tproof ' } })
    assert.equal(result.pages.length, 3)
    assert.deepEqual(result.pages.map(sheet => sheet.notes.length), [0, 1, 0])
    result.pages.forEach((sheet, index) => {
      assert.ok(Math.abs(sheet.bodyWidth * 25.4 / 96 - (index === 1 ? 60 : 90)) < .1)
      assert.equal(sheet.column!.hidden, index !== 1)
      assert.match(sheet.column!.className, /h2p-annotations review-notes proof/)
      assert.equal(sheet.column!.fontSize, '15px')
      assert.equal(sheet.column!.color, 'rgb(90, 40, 20)')
    })
    assertLayout(result)
    assert.match(result.snapshot.html, /h2p-annotations review-notes proof/)
  })

  it("rolls back narrowing at late anchors without losing preceding prose or footnotes", async () => {
    const paragraphs = Array.from({ length: 18 }, (_, index) => `<p id="paragraph-${index}">${index}: ` +
      'Prose that wraps differently when the annotation column opens. '.repeat(3) +
      ([5, 13].includes(index) ? `<span data-pageweft-annotation-ref="c${index}">Anchored words.</span>` : '') +
      (index === 3 ? '<a role="doc-noteref" href="#f">1</a>' : '') + '</p>').join('')
    const result = await render({ source: paragraphs + '<aside id="c5" data-pageweft-annotation>First comment.</aside>' +
      '<aside id="c13" data-pageweft-annotation>Second comment.</aside><aside id="f" role="doc-footnote">Footnote evidence.</aside>',
      css, annotations: { ...annotations, reserveEmptyColumn: false } })
    assert.equal(result.report.diagnostics.annotations!.placed, 2)
    assert.equal(result.report.diagnostics.footnotes.placed, 1)
    assert.ok(result.pages.some(sheet => sheet.notes.length === 0))
    for (const sheet of result.pages) assert.ok(Math.abs(sheet.bodyWidth * 25.4 / 96 - (sheet.notes.length ? 60 : 90)) < .1)
    assert.equal(result.pages.map(sheet => sheet.body).join('').replace(/\s/g, ''), paragraphs.replace(/<[^>]*>/g, '').replace(/\s/g, ''))
    assertLayout(result)
  })

  it("excludes marked cover, contents and chapter pages from empty-column reservation", async () => {
    const source = '<section class="sheet full:width"><h1>Cover</h1></section>' +
      '<nav class="sheet full:width" data-pageweft-toc></nav>' +
      '<section class="sheet full:width"><h1>Chapter title</h1></section>' +
      '<section class="sheet"><p data-pageweft-annotation-ref="c">Annotated body.</p></section>' +
      '<section class="sheet full:width"><p data-pageweft-annotation-ref="d">Marked but annotated.</p></section>' +
      '<section class="sheet"><p>Ordinary unannotated body.</p></section>' +
      '<aside id="c" data-pageweft-annotation>First note.</aside><aside id="d" data-pageweft-annotation>Second note.</aside>'
    const options = { ...annotations, reserveEmptyColumn: true, excludeEmptyColumnClassName: 'full:width' }
    const input = { source, css: css + '.sheet{break-before:page}h1{text-align:center}', toc: true, annotations: options }
    const result = await render(input)
    assert.equal(result.pages.length, 6)
    assert.deepEqual(result.pages.map(sheet => sheet.column!.hidden), [true, true, true, false, false, false])
    for (const [index, sheet] of result.pages.entries()) {
      assert.ok(Math.abs(sheet.bodyWidth * 25.4 / 96 - (index < 3 ? 90 : 60)) < .1)
    }
    assert.equal(result.report.diagnostics.annotations!.placed, 2)
    assert.match(result.snapshot.html, /full:width/)
    assertLayout(result)
    const defaultReservation = await render({ ...input, annotations: { ...annotations, reserveEmptyColumn: true } })
    assert.ok(defaultReservation.pages.every(sheet => !sheet.column!.hidden))
    const collapsed = await render({ ...input, annotations: { ...options, reserveEmptyColumn: false } })
    assert.deepEqual(collapsed.pages.map(sheet => sheet.column!.hidden), [true, true, true, false, false, true])
    assertLayout(collapsed)
  })

  it("retains exclusion through fragments and rolls it back after failed trials", async () => {
    const options = { ...annotations, reserveEmptyColumn: true, excludeEmptyColumnClassName: 'full-width' }
    const prose = 'Marked prose across multiple pages. '.repeat(150)
    const comment = 'A continuing annotation. '.repeat(65)
    const result = await render({ source: '<p data-pageweft-annotation-ref="c">Opening anchor.</p>' +
      `<section class="full-width" style="break-before:page"><p>${prose}</p></section>` +
      '<p style="break-before:page">Reserved ending.</p>' + `<aside id="c" data-pageweft-annotation>${comment}</aside>`,
      css, annotations: options })
    assert.ok(result.report.diagnostics.annotations!.continuationCount > 0)
    assert.ok(result.pages.some(sheet => sheet.column!.hidden))
    for (const sheet of result.pages) {
      const reserve = sheet.notes.length > 0 || sheet.body!.includes('Reserved ending.')
      assert.equal(sheet.column!.hidden, !reserve)
      assert.ok(Math.abs(sheet.bodyWidth * 25.4 / 96 - (reserve ? 60 : 90)) < .1)
    }
    assert.equal(result.pages.flatMap(sheet => sheet.notes).map(note => note.text).join(''), comment)
    assert.equal(result.pages.map(sheet => sheet.body).join(''), 'Opening anchor.' + prose + 'Reserved ending.')
    assertLayout(result)
    const rollback = await render({ source: '<div style="height:80mm">Opening block.</div>' +
      '<div class="full-width" style="height:70mm;break-inside:avoid">Marked block.</div>' +
      '<p style="break-before:page" data-pageweft-annotation-ref="c">Anchor.</p><aside id="c" data-pageweft-annotation>Note.</aside>',
      css, annotations: options })
    assert.deepEqual(rollback.pages.map(sheet => sheet.column!.hidden), [false, true, false])
    assertLayout(rollback)
  })

  it("keeps adaptive layout fragments within the narrowed page", async () => {
    for (const display of ['grid', 'flex']) {
      const source = '<div class="cards">' + Array.from({ length: 8 }, (_, index) =>
        `<div class="card" ${[3, 7].includes(index) ? `data-pageweft-annotation-ref="c${index}"` : ''}>Card ${index}<svg width="80" height="180"><rect width="80" height="180"/></svg></div>`).join('') + '</div>' +
        [3, 7].map(index => `<aside id="c${index}" data-pageweft-annotation>Comment ${index}.</aside>`).join('')
      const result = await render({ source, annotations: { ...annotations, reserveEmptyColumn: false },
        css: css + `.cards{display:${display};grid-template-columns:repeat(auto-fit,minmax(130px,1fr));flex-wrap:wrap;gap:8px}.card{flex:1 0 130px;min-width:0}.card svg{display:block}` })
      assert.equal(result.report.diagnostics.annotations!.placed, 2)
      assert.equal(result.pages.map(sheet => sheet.body).join(''), Array.from({ length: 8 }, (_, index) => `Card ${index}`).join(''))
      assert.ok(!result.report.warnings.some(warning => warning.includes('缩放')), JSON.stringify(result.report.warnings))
      const plain = result.pages.find(sheet => sheet.notes.length === 0 && sheet.cardWidths.length > 0)
      assert.ok(plain, 'a failed annotated row leaves a full-width preceding fragment')
      assert.ok(plain.cardWidths.every(width => Math.abs(width * 2 + 8 - plain.bodyWidth) < 1))
      assertLayout(result)
    }
  })

  it("collapses after annotation continuations and ignores invisible references when wrapping", async () => {
    const options = { ...annotations, reserveEmptyColumn: false }
    const comment = 'Continued comment. '.repeat(45)
    const source = '<p data-pageweft-annotation-ref="c">Opening</p>' +
      '<p>' + 'Continuous main text. '.repeat(220) + '</p><aside id="c" data-pageweft-annotation>' + comment + '</aside>'
    const result = await render({ source, css, annotations: options })
    assert.ok(result.report.diagnostics.annotations!.continuationCount > 0)
    assert.equal(result.pages.flatMap(sheet => sheet.notes).map(note => note.text).join(''), comment)
    assert.ok(result.pages.some(sheet => sheet.notes.length === 0))
    for (const sheet of result.pages) assert.ok(Math.abs(sheet.bodyWidth * 25.4 / 96 - (sheet.notes.length ? 60 : 90)) < .1)
    assertLayout(result)
    const prose = 'A paragraph with enough words to cross several page boundaries. '.repeat(70)
    const plain = await render({ source: `<p>${prose}</p>`, css, annotations: options })
    const hidden = await render({ source: `<p>${prose}<span hidden data-pageweft-annotation-ref="h"></span></p><aside id="h" data-pageweft-annotation>Hidden</aside>`, css, annotations: options })
    assert.deepEqual(hidden.pages.map(sheet => sheet.body!.replace(/\u2060/g, '')), plain.pages.map(sheet => sheet.body))
    assert.ok(hidden.pages.every(sheet => sheet.column!.hidden))
    assertLayout(hidden)
  })

  it("continues long comments and long footnotes using separate queues", async () => {
    const comment = "Long comment context. ".repeat(180)
    const footnote = "Long footnote evidence. ".repeat(120)
    const result = await render({ source: '<p><span data-pageweft-annotation-ref="comment">Shared anchor</span>' +
      '<a role="doc-noteref" href="#footnote">1</a></p>' +
      `<aside id="comment" class="comment" data-pageweft-annotation>${comment}</aside>` +
      `<aside id="footnote" role="doc-footnote">${footnote}</aside>`,
      css: css + "@page{@footnote{max-height:30%}}", annotations: { ...annotations, reserveEmptyColumn: false } })
    assert.ok(result.report.diagnostics.annotations!.continuationCount > 0)
    assert.ok(result.report.diagnostics.footnotes.continuationCount > 0)
    assert.equal(result.pages.flatMap(sheet => sheet.notes).map(note => note.text).join(""), comment)
    assert.equal(result.pages.flatMap(sheet => sheet.footnotes).map(note => note.text).join(""), footnote)
    assertLayout(result)
  })

  it("bounds source and note measurements across adaptive trials", async t => {
    const grid = await probe({ html: '<div class="cards">' + Array.from({ length: 400 }, (_, index) =>
      `<div class="card" ${index === 0 ? 'data-pageweft-annotation-ref="c"' : ''}>Item ${index}</div>`).join('') +
      '</div><aside id="c" data-pageweft-annotation>Comment.</aside>', annotations: { ...annotations, reserveEmptyColumn: false },
      css: 'body{font:12px/1.5 sans-serif}.cards{display:grid;grid-template-columns:repeat(2,1fr);gap:8px}.card{height:60px}' })
    assert.ok(grid.sourceItemReads <= 1600, `source item reads: ${grid.sourceItemReads}`)
    assert.equal(grid.report.diagnostics.pageOverflow.count, 0)
    const dense = await probe({ html: Array.from({ length: 200 }, (_, index) =>
      `<p data-pageweft-annotation-ref="c${index}">Anchor ${index}</p><aside id="c${index}" data-pageweft-annotation>Comment ${index}.</aside>`).join(''),
      css: 'body{font:12px/1.5 sans-serif}', annotations: { ...annotations, reserveEmptyColumn: false } })
    assert.ok(dense.noteReads < 1000, `note reads: ${dense.noteReads}`)
    assert.equal(dense.report.diagnostics.annotations!.placed, 200)
    assert.equal(dense.report.diagnostics.pageOverflow.count, 0)
    t.diagnostic(JSON.stringify({ sourceItemReads: grid.sourceItemReads, noteReads: dense.noteReads }))
  })

  it("schedules tail continuations, bounds text probes and enforces operation limits", async t => {
    const text = 'Comment context with evidence. '.repeat(2000)
    const input = { html: `<p data-pageweft-annotation-ref="c">Anchor</p><aside id="c" data-pageweft-annotation>${text}</aside>`,
      css: 'body{font:12px/1.5 sans-serif}', annotations: { layout, widthMm: 30, gapMm: 6, reserveEmptyColumn: false } }
    const result = await probe(input)
    assert.equal(result.text, text)
    assert.ok(result.report.pageCount > 30)
    assert.ok(result.yieldedPages.some(page => page > 2), 'tail pages yield to the event loop')
    assert.ok(result.measuredCharacters < text.length * 25, `measured characters: ${result.measuredCharacters}`)
    assert.equal(result.report.diagnostics.pageOverflow.count, 0)
    await assert.rejects(probe(input, 3), /布局操作超过安全上限 3 次/)
    t.diagnostic(JSON.stringify({ pages: result.report.pageCount, measuredCharacters: result.measuredCharacters, yields: result.yieldedPages.length }))
  })

  it("remeasures continuations under page-specific annotation styles", async () => {
    const comment = 'A note with page-specific typography. '.repeat(150)
    const result = await render({ source: `<p data-pageweft-annotation-ref="c">Anchor</p><aside id="c" data-pageweft-annotation>${comment}</aside>`,
      css: css + '[data-page-number="2"] .h2p-annotation-body{font-size:18px;line-height:2}', annotations })
    assert.ok(result.pages.length > 2)
    assert.equal(result.pages.flatMap(sheet => sheet.notes).map(note => note.text).join(''), comment)
    assertLayout(result)
  })

  it("keeps a complete note whole when only the continuation marker would overflow", async () => {
    const comment = 'word '.repeat(60)
    const result = await render({ source: `<p data-pageweft-annotation-ref="c">Anchor</p><aside id="c" data-pageweft-annotation>${comment}</aside>`,
      css: css + '.h2p-annotation-body{font:10px/12px sans-serif}.h2p-annotation-next{height:390px}', annotations })
    assert.equal(result.pages.length, 1)
    assert.equal(result.pages[0]!.notes[0]!.text, comment)
    assertLayout(result)
  })

  it("invalidates note measurements when relational styles follow changing body trials", async () => {
    const result = await render({ source: '<p data-pageweft-annotation-ref="a">First</p><p class="later" data-pageweft-annotation-ref="b">Second</p>' +
      '<aside id="a" data-pageweft-annotation>First comment with context.</aside><aside id="b" data-pageweft-annotation>Second comment.</aside>',
      css: css + '.h2p-page:has(.later) .h2p-annotation-body{font-size:20px;line-height:1.6}', annotations })
    assert.equal(result.report.diagnostics.annotations!.placed, 2)
    assertLayout(result)
  })

  it("cancels the preview while tail annotations are still being paginated", async () => {
    const result = await page.evaluate(async layout => {
      const entry = "/browser.js"
      const { PaginatedView, PageweftError } = await import(entry) as typeof import("../src/index.js")
      const container = document.querySelector("#preview")!
      const view = new PaginatedView(container), controller = new AbortController()
      let stoppedAt = 0
      const timer = setInterval(() => {
        const sheet = container.querySelector("iframe")?.contentDocument?.querySelector<HTMLElement>(".h2p-page")
        const number = Number(sheet?.dataset.pageNumber)
        if (number >= 3) { stoppedAt = number; controller.abort() }
      }, 0)
      try {
        await view.render({ source: '<p data-pageweft-annotation-ref="c">Anchor</p><aside id="c" data-pageweft-annotation>' +
          'Comment context with evidence. '.repeat(2000) + '</aside>', annotations: { layout, widthMm: 30, gapMm: 6 } },
          { signal: controller.signal, timeoutMs: 0 })
        return { code: "completed", stoppedAt, frames: container.querySelectorAll("iframe").length }
      } catch (error) {
        return { code: error instanceof PageweftError ? error.code : "unknown", stoppedAt, frames: container.querySelectorAll("iframe").length }
      } finally { clearInterval(timer); view.destroy() }
    }, layout)
    assert.equal(result.code, "RENDER_ABORTED")
    assert.ok(result.stoppedAt >= 3)
    assert.equal(result.frames, 0)
  })

  it("supports shared ranges, point anchors, spanning ranges, lists and table cells", async () => {
    const result = await render({ source: '<p><span data-pageweft-annotation-ref="a b">Shared range</span></p>' +
      '<ul><li>Point anchor<span data-pageweft-annotation-ref="c"></span></li></ul>' +
      '<table><tr><td data-pageweft-annotation-ref="d">Cell anchor</td></tr></table>' +
      '<p><span data-pageweft-annotation-ref="e">' + "A spanning range with text. ".repeat(90) + '</span></p>' +
      ["a", "b", "c", "d", "e"].map(id => `<aside id="${id}" class="comment" data-pageweft-annotation>Comment ${id}.</aside>`).join(""), css, annotations })
    assert.equal(result.report.diagnostics.annotations!.placed, 5)
    assert.deepEqual(result.pages.flatMap(sheet => sheet.notes).map(note => note.id), ["a", "b", "c", "d", "e"])
    assertLayout(result)
  })

  it("skips forced blanks and recomputes the main width on named pages", async () => {
    const result = await render({ source: '<section><span data-pageweft-annotation-ref="c">First</span></section>' +
      '<section class="wide">Second</section><aside id="c" class="comment" data-pageweft-annotation>' +
      "Long comment. ".repeat(160) + '</aside>', css: css + '@page wide{size:140mm 130mm}.wide{page:wide;break-before:right}', annotations })
    assert.ok(result.pages[1]!.blank)
    assert.equal(result.pages[1]!.notes.length, 0)
    assert.ok(Math.abs(result.pages[2]!.bodyWidth * 25.4 / 96 - 90) < .1)
    assertLayout(result)
    const namedFirst = await render({ source: '<section style="page:wide"><p data-pageweft-annotation-ref="c">Named first page</p></section>' +
      '<aside id="c" class="comment" data-pageweft-annotation>Comment.</aside>',
      css: css + '@page{size:40mm 130mm}@page wide{size:140mm 130mm}', annotations })
    assert.ok(Math.abs(namedFirst.pages[0]!.bodyWidth * 25.4 / 96 - 90) < .1)
    assertLayout(namedFirst)
  })

  it("preserves the full main width without annotations and validates ambiguous inputs", async () => {
    const plain = await render({ source: '<p>Text<a role="doc-noteref" href="#f">1</a></p><aside id="f" role="doc-footnote">Footnote.</aside>', css })
    const enabled = await render({ source: '<p>Text<a role="doc-noteref" href="#f">1</a></p><aside id="f" role="doc-footnote">Footnote.</aside>', css, annotations })
    assert.equal(plain.pages[0]!.bodyWidth, enabled.pages[0]!.bodyWidth)
    assert.equal(enabled.report.diagnostics.annotations, undefined)
    await assert.rejects(render({ source: '<p id="c" data-pageweft-annotation-ref="c">Text</p><aside id="c" data-pageweft-annotation>Comment.</aside>', css, annotations }), /唯一/)
    await assert.rejects(render({ source: '<p data-pageweft-annotation-ref="c">Text</p><aside id="c" data-pageweft-annotation>Comment.</aside>', css, annotations: { layout, widthMm: 200 } }), /有效宽度/)
  })

  it("excludes comment headings from the TOC and reports invisible anchors", async () => {
    const source = '<h1>Chapter</h1><p data-pageweft-annotation-ref="comment">Text</p>' +
      '<span hidden data-pageweft-annotation-ref="hidden"></span>' +
      '<aside id="comment" data-pageweft-annotation><h2>Review heading</h2>Visible comment.</aside>' +
      '<aside id="hidden" data-pageweft-annotation>Hidden comment.</aside>'
    const enabled = await render({ source, css, annotations, toc: true })
    assert.equal(enabled.report.toc!.entries.length, 1)
    assert.equal(enabled.report.toc!.entries[0]!.children.length, 0)
    assert.equal(enabled.report.diagnostics.annotations!.placed, 1)
    assert.ok(enabled.report.warnings.some(warning => warning.includes("没有可见正文锚点")))
    assert.ok(enabled.snapshot.html.includes('aria-describedby="comment"'))
    const disabled = await render({ source, css, outline: true })
    assert.equal(disabled.report.outline!.length, 1)
    assert.equal(disabled.report.diagnostics.annotations, undefined)
    assert.ok(!disabled.pages.some(sheet => sheet.body?.includes("Visible comment")))
    assertLayout(enabled)
  })

  it("waits through continuation pages before placing an indivisible annotated block", async () => {
    const result = await render({ source: '<p data-pageweft-annotation-ref="a">First</p>' +
      '<div data-pageweft-annotation-ref="b" style="break-inside:avoid;break-before:page"><svg width="30" height="30"><rect width="30" height="30"/></svg>Second</div>' +
      '<aside id="a" class="comment" data-pageweft-annotation>' + "Long context. ".repeat(300) + '</aside>' +
      '<aside id="b" class="comment" data-pageweft-annotation>Second comment.</aside>', css, annotations })
    const lastA = result.report.diagnostics.annotations!.pages.filter(note => note.id === "a").at(-1)!.page
    const firstB = result.report.diagnostics.annotations!.pages.find(note => note.id === "b")!.page
    assert.ok(firstB >= lastA && firstB > 2)
    assertLayout(result)
  })

  it("fits horizontal text fragments and scales atomic roots without splitting them", async () => {
    const nowrap = "A comment that must never escape the printable sidebar. ".repeat(8)
    const result = await render({ source: '<p data-pageweft-annotation-ref="a">First</p>' +
      `<aside id="a" class="comment" style="white-space:nowrap" data-pageweft-annotation>${nowrap}</aside>`, css, annotations })
    assert.equal(result.pages.flatMap(sheet => sheet.notes).map(note => note.text).join(""), nowrap)
    assertLayout(result)
    const atomic = await render({ source: '<p data-pageweft-annotation-ref="code">Code</p>' +
      '<pre id="code" data-pageweft-annotation>' + "const value = 1;\n".repeat(100) + '</pre>', css, annotations })
    assert.equal(atomic.report.diagnostics.annotations!.pages.length, 1)
    assert.ok(atomic.report.warnings.some(warning => warning.includes("缩放")))
    assertLayout(atomic)
  })

  it("prints the stable snapshot and headless PDF with the same pagination", async () => {
    const source = '<h1 id="title">Annotations and footnotes</h1><p style="margin-top:40px"><span data-pageweft-annotation-ref="comment">' +
      'The highlighted passage has an independent comment.</span><a role="doc-noteref" href="#footnote">1</a></p>' +
      '<p style="margin-top:60px">Both regions remain visible when printed.</p>' +
      '<aside id="comment" class="comment" data-pageweft-annotation>Review comment: clarify this claim and retain the evidence below.</aside>' +
      '<aside id="footnote" role="doc-footnote">Source evidence, kept in the bottom footnote area.</aside>'
    const input = { source, css: css + ".proof{color:rgb(80,30,20);font-size:11px}", annotations: { ...annotations, reserveEmptyColumn: false, className: "proof" }, outline: true }
    const result = await render(input)
    const print = await browser.newPage()
    try {
      await print.setContent(result.snapshot.html)
      await print.evaluate(async () => { await document.fonts.ready })
      await print.emulateMediaType("print")
      assert.equal(await print.$eval('.h2p-annotations.proof', node => getComputedStyle(node).color), 'rgb(80, 30, 20)')
      const bytes = await print.pdf({ preferCSSPageSize: true, printBackground: true })
      const { renderPdf } = await nodeLibrary()
      const headless = await renderPdf({ html: source, css: input.css, annotations: input.annotations, outline: true }, { executablePath: await chromiumExecutable() })
      assert.equal((await PDFDocument.load(bytes)).getPageCount(), result.report.pageCount)
      assert.equal((await PDFDocument.load(headless.bytes)).getPageCount(), result.report.pageCount)
      assert.deepEqual(headless.report.diagnostics.annotations, result.report.diagnostics.annotations)
      await mkdir(".tmp/annotations", { recursive: true })
      await writeFile(`.tmp/annotations/coexist-${layout}.pdf`, bytes)
      await writeFile(`.tmp/annotations/coexist-${layout}.html`, result.snapshot.html)
      await print.screenshot({ path: `.tmp/annotations/coexist-${layout}.png`, fullPage: true })
      assertLayout(result)
    } finally { await print.close() }
  })
})
