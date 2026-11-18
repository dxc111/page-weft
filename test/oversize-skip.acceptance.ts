import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { after, before, describe, it } from "node:test"
import puppeteer, { type Browser, type Page } from "puppeteer-core"
import { chromiumExecutable } from "./support/chromium.js"
import type { OversizeMode } from "../src/render-model.js"

describe("element-level oversize opt-out", () => {
  let browser: Browser, page: Page, bundle: string
  before(async () => {
    browser = await puppeteer.launch({ executablePath: await chromiumExecutable(), headless: true })
    page = await browser.newPage()
    await page.setContent("<!doctype html><main></main>")
    bundle = await readFile("dist/index.js", "utf8")
  })
  after(async () => { await browser?.close() })

  const render = (source: string, css = "", oversizeMode: OversizeMode = "scale") =>
    page.evaluate(async ({ source, css, bundle, oversizeMode }) => {
      const url = URL.createObjectURL(new Blob([bundle], { type: "text/javascript" }))
      const { PaginatedView } = await import(url) as typeof import("../src/index.js")
      const view = new PaginatedView(document.querySelector("main")!)
      try {
        const result = await view.render({ source, oversizeMode, outline: false,
          css: "@page{size:A4;margin:20mm}body{font:16px/24px sans-serif}p{margin:0}.box{width:200px;height:120px;break-inside:avoid}.inner{width:1000px;height:30px}" + css })
        const doc = result.frame.contentDocument!
        return {
          pages: result.pageCount,
          overflow: result.report.diagnostics.pageOverflow.count,
          decisions: result.report.diagnostics.decisions,
          items: [...doc.querySelectorAll<HTMLElement>(".h2p-output [data-case]")].map(node => ({
            id: node.dataset.case, page: Number(node.closest<HTMLElement>(".h2p-page")!.dataset.pageNumber),
            text: node.textContent, width: node.getBoundingClientRect().width, height: node.getBoundingClientRect().height,
            scale: node.closest<HTMLElement>(".h2p-scale-slot")?.dataset.h2pScale ?? null
          }))
        }
      } finally { view.destroy(); URL.revokeObjectURL(url) }
    }, { source, css, bundle, oversizeMode })

  it("keeps marked components together at their authored size while an unmarked sibling still scales", async () => {
    const result = await render('<p>INTRO</p>' +
      '<div class="box" data-case="first" data-pageweft-skip-oversize><div class="inner" style="transform:translateX(1px)">FIRST</div></div>' +
      '<div class="box" data-case="second" data-pageweft-skip-oversize><div class="inner">SECOND</div></div>' +
      '<img data-case="normal" width="1200" height="100" src="data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%271200%27 height=%27100%27/%3E">')
    for (const item of result.items.slice(0, 2)) {
      assert.equal(item.page, 1)
      assert.equal(item.scale, null)
      assert.equal(item.width, 200)
      assert.equal(item.height, 120)
    }
    assert.deepEqual(result.items.slice(0, 2).map(item => item.text), ["FIRST", "SECOND"])
    assert.ok(Number(result.items[2]!.scale) > 0 && Number(result.items[2]!.scale) < 1)
    assert.equal(result.decisions.filter(d => d.code === "OVERSIZE_SCALED").length, 1)
  })

  it("still respects the remaining page height and authored forced breaks", async () => {
    for (const forced of [false, true]) {
      const result = await render('<div class="box" data-case="first" data-pageweft-skip-oversize>FIRST</div>' +
        '<div class="box" data-case="second" data-pageweft-skip-oversize>SECOND</div>',
      forced ? '.box{height:120px}.box+.box{break-before:page}' : '.box{height:500px}')
      assert.equal(result.pages, 2)
      assert.deepEqual(result.items.map(item => item.page), [1, 2])
      assert.ok(result.items.every(item => item.scale === null))
      assert.equal(result.overflow, 0)
    }
  })

  it("reports a genuinely oversized marked box without scaling it or disabling strict errors", async () => {
    const source = '<div class="box" data-case="tall" data-pageweft-skip-oversize>TALL</div>'
    const result = await render(source, '.box{height:1200px}')
    assert.equal(result.items[0]!.scale, null)
    assert.equal(result.items[0]!.height, 1200)
    assert.ok(result.overflow > 0)
    assert.ok(result.decisions.some(d => d.code === "OVERSIZE_OVERFLOW"))
    await assert.rejects(render(source, '.box{height:1200px}', 'error'), /超出单页/)
  })
})
