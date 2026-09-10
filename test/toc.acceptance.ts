import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { after, before, describe, it } from "node:test"
import puppeteer, { type Browser, type Page } from "puppeteer-core"
import { exampleRequest } from "../src/studio-data.js"
import type { RenderRequest } from "../src/contract.js"
import { flattenToc } from "../src/toc.js"
import type { PaginationReport } from "../src/browser/pagination/paginator.js"
import { chromiumExecutable } from "./support/chromium.js"

const render = async (page: Page, html: string, toc: RenderRequest["toc"] = true, css = "") => {
  await page.setContent('<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>')
  await page.emulateMediaType("print")
  await page.addScriptTag({ path: path.resolve("dist/public/render.js"), type: "module" })
  return page.evaluate((request) => (globalThis as typeof globalThis & {
    renderForPdf: (input: RenderRequest) => Promise<PaginationReport>
  }).renderForPdf(request), {
    ...exampleRequest, html, toc, oversizeMode: "overflow" as const,
    css: `@page{size:A5;margin:12mm}body{font:13px/1.5 sans-serif}${css}`
  })
}

describe("table of contents pagination", () => {
  let browser: Browser
  before(async () => { browser = await puppeteer.launch({ executablePath: await chromiumExecutable(), headless: true }) })
  after(async () => { await browser?.close() })

  it("resolves a multi-page directory through 9/10 and 99/100 page numbers", async () => {
    const page = await browser.newPage()
    try {
      const chapters = Array.from({ length: 102 }, (_, index) =>
        `<section><h2${index === 5 ? ' id="中文.目标:六"' : ""}>${index % 2 ? "重复标题" : `章节 ${index}`}</h2><p>正文 ${index}</p></section>`).join("")
      const report = await render(page, `<article><h1>全书</h1>${chapters}
        <h2 hidden>隐藏标题</h2><div style="display:none"><h2>样式隐藏</h2></div>
        <h2 data-pageweft-toc-exclude>排除标题</h2></article>`, true, "section{break-before:page}")
      const entries = flattenToc(report.toc!.entries)
      assert.equal(entries.length, 103)
      assert.ok(report.toc!.passes >= 2)
      assert.ok(report.pageCount > 102)
      const actual = await page.evaluate(() => {
        const output = document.querySelector(".h2p-output")!
        const ids = [...output.querySelectorAll<HTMLElement>("[id]")].map((node) => node.id)
        return {
          ids,
          directoryPages: output.querySelectorAll(".h2p-page:has([data-pageweft-toc])").length,
          rows: [...output.querySelectorAll<HTMLElement>("[data-pageweft-page-number]")].map((slot) => {
            const target = document.getElementById(slot.dataset.pageweftPageNumber!)!
            return { id: target.id, printed: slot.textContent, actual: Number(target.closest<HTMLElement>(".h2p-page")!.dataset.pageNumber) }
          })
        }
      })
      assert.equal(new Set(actual.ids).size, actual.ids.length)
      assert.ok(actual.directoryPages >= 2)
      assert.equal(actual.rows.length, entries.length)
      for (const item of actual.rows) {
        assert.equal(item.printed, String(item.actual))
        assert.equal(entries.find(({ id }) => id === item.id)!.page, item.actual)
      }
      assert.deepEqual((report.diagnostics.pageOverflow as { count: number }).count, 0)
    } finally { await page.close() }
  })

  it("keeps an authored directory's order, labels, nesting and insertion point", async () => {
    const page = await browser.newPage()
    try {
      const report = await render(page, `<div class="cover">封面</div>
        <nav id="contents"><p>作者目录</p><ol><li><a href="#b">自定 B</a>
        <ol><li><a href="#a">自定 A</a></li></ol></li></ol></nav>
        <h2 id="a">正文 A</h2><p>正文</p><h2 id="b">正文 B</h2>`, { container: "#contents" }, ".cover{break-after:page}")
      assert.equal(report.toc!.entries[0]!.title, "自定 B")
      assert.equal(report.toc!.entries[0]!.children[0]!.id, "a")
      assert.deepEqual(flattenToc(report.toc!.entries).map(({ id }) => id), ["b", "a"])
      assert.equal(await page.$eval("#contents", (node) => Number(node.closest<HTMLElement>(".h2p-page")!.dataset.pageNumber)), 2)
    } finally { await page.close() }
  })

  it("repaginates when wider page numbers wrap titles onto extra TOC pages", async () => {
    const page = await browser.newPage()
    try {
      const html = Array.from({ length: 25 }, () => "<section><h1>AB</h1></section>").join("")
      const css = "@page{size:80mm 60mm;margin:8mm}body{font:16px/20px monospace}[data-pageweft-toc]{width:64px}[data-pageweft-toc-title]{margin:0}section{break-before:page}"
      await assert.rejects(render(page, html, { maxPasses: 2 }, css), /TOC_NOT_CONVERGED/)
      const report = await render(page, html, true, css)
      assert.ok(report.toc!.passes > 2)
      assert.equal(report.toc!.entries[0]!.page, 10)
      assert.equal(report.pageCount, 34)
      const labels = await page.$$eval("[data-pageweft-page-number]", (slots) => slots.map((slot) => slot.textContent))
      assert.deepEqual(labels, flattenToc(report.toc!.entries).map(({ pageLabel }) => pageLabel))
      assert.equal((report.diagnostics.pageOverflow as { count: number }).count, 0)
    } finally { await page.close() }
  })

  it("fails explicitly for ambiguous or missing targets and exhausted passes", async () => {
    const page = await browser.newPage()
    try {
      await assert.rejects(render(page, '<h1 id="same">A</h1><h2 id="same">B</h2>'), /TOC_INVALID_INPUT/)
      await assert.rejects(render(page, '<nav role="doc-toc"><a href="#missing">失效</a></nav><h1>A</h1>'), /TOC_MISSING_TARGET/)
      await assert.rejects(render(page, "<h1>A</h1>", { maxPasses: 1 }), /TOC_NOT_CONVERGED/)
      await assert.rejects(render(page, "<h1>A</h1>", { selector: "[" }), /TOC_INVALID_INPUT/)
      const plain = await render(page, "<h1>A</h1>", false)
      assert.equal(plain.toc, undefined)
      assert.equal(await page.$("[data-pageweft-toc]"), null)
      const empty = await render(page, "<p>没有标题的正文</p>")
      assert.equal(empty.pageCount, 1)
      assert.deepEqual(empty.toc!.entries, [])
      assert.equal(await page.$("[data-pageweft-toc]"), null)
    } finally { await page.close() }
  })

  it("keeps document TOC links and bookmarks without adding preview navigation", async () => {
    const page = await browser.newPage()
    try {
      await page.setViewport({ width: 1000, height: 700 })
      await page.setContent('<!doctype html><main id="preview"></main>')
      const library = await readFile("dist/index.js", "utf8")
      const state = await page.evaluate(async (source) => {
        const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }))
        const { PaginatedView, TocError } = await import(url) as typeof import("../src/index.js")
        URL.revokeObjectURL(url)
        const view = new PaginatedView(document.querySelector("#preview")!)
        let errorCode: string | undefined
        try {
          await view.render({ source: "<h1>A</h1>", css: "", format: "A4", landscape: false, marginMm: 14,
            oversizeMode: "overflow", toc: { maxPasses: 1 } })
        } catch (error) {
          if (error instanceof TocError) errorCode = error.code
        }
        const result = await view.render({
          source: '<h1>开始</h1><div style="height:600mm"></div><h2 id="end">终点</h2>',
          css: "body{font:14px/1.5 sans-serif}", format: "A4", landscape: false, marginMm: 14, oversizeMode: "overflow", toc: true
        })
        const doc = result.frame.contentDocument!
        const links = [...doc.querySelectorAll<HTMLAnchorElement>(".h2p-output [data-pageweft-toc] a")]
        links.at(-1)!.click()
        await new Promise(requestAnimationFrame)
        return { errorCode, navigation: doc.querySelectorAll("[data-pageweft-navigation]").length,
          labels: links.map((link) => link.querySelector("[data-pageweft-toc-label]")!.textContent),
          pageLabel: links.at(-1)!.querySelector("[data-pageweft-page-number]")!.textContent,
          expected: result.report.toc!.entries[0]!.children[0]!.pageLabel,
          outline: result.printDocument.outline[0]!.children[0]!.title, scroll: window.scrollY }
      }, library)
      assert.equal(state.errorCode, "TOC_NOT_CONVERGED")
      assert.equal(state.navigation, 0)
      assert.deepEqual(state.labels, ["开始", "终点"])
      assert.equal(state.pageLabel, state.expected)
      assert.equal(state.outline, "终点")
      assert.ok(state.scroll > 0)
    } finally { await page.close() }
  })
})
