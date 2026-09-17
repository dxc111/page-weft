import assert from "node:assert/strict"
import { readFile, mkdir, writeFile } from "node:fs/promises"
import { after, before, describe, it } from "node:test"
import puppeteer, { type Browser, type Page } from "puppeteer-core"
import { PDFDocument } from "pdf-lib"
import type { PaginatedViewRequest } from "../src/index.js"
import { chromiumExecutable } from "./support/chromium.js"
import { nodeLibrary } from "./support/library.js"

describe("anchored annotations alongside footnotes", () => {
  let browser: Browser, page: Page
  before(async () => {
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
  const annotations = { widthMm: 25, gapMm: 5, noteGapMm: 2 }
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
    await assert.rejects(render({ source: '<p data-pageweft-annotation-ref="c">Text</p><aside id="c" data-pageweft-annotation>Comment.</aside>', css, annotations: { widthMm: 200 } }), /有效宽度/)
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
      await writeFile(".tmp/annotations/coexist.pdf", bytes)
      await writeFile(".tmp/annotations/coexist.html", result.snapshot.html)
      await print.screenshot({ path: ".tmp/annotations/coexist.png", fullPage: true })
      assertLayout(result)
    } finally { await print.close() }
  })
})
