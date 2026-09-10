import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { before, after, describe, it } from "node:test"
import puppeteer, { type Browser } from "puppeteer-core"
import { chromiumExecutable } from "./support/chromium.js"

describe("rich table cells and image readiness", () => {
  let browser: Browser
  before(async () => { browser = await puppeteer.launch({ executablePath: await chromiumExecutable(), headless: true }) })
  after(async () => { await browser?.close() })

  for (const scenario of ["nested-table", "code", "list", "rowspan", "images", "hidden-image"] as const) {
    it(`preserves ${scenario} in page fragments`, async () => {
      const page = await browser.newPage()
      try {
        await page.setContent('<!doctype html><main id="preview"></main>')
        const bundle = await readFile("dist/index.js", "utf8")
        const result = await page.evaluate(async ({ bundle, scenario }) => {
          const url = URL.createObjectURL(new Blob([bundle], { type: "text/javascript" }))
          const { PaginatedView } = await import(url) as typeof import("../src/index.js")
          URL.revokeObjectURL(url)
          const canvas = document.createElement("canvas")
          canvas.width = 160; canvas.height = 120
          const image = `<img src="${canvas.toDataURL()}">`
          const tokens = Array.from({ length: 80 }, (_, i) => `CELL${String(i).padStart(3, "0")}END`)
          const lines = tokens.map(t => `${t} 跨页内容检查。`)
          let content = lines.join(" ")
          if (scenario === "nested-table") content = `<table><caption id="nested-caption" style="caption-side:bottom">NESTEDCAPTION</caption><tbody>${lines.map((t, i) => `<tr id="row-${i}"><td>${t}</td><td>${image}</td></tr>`).join("")}</tbody></table>`
          if (scenario === "code") content = `<pre><code>${lines.join("\n")}</code></pre>`
          if (scenario === "list") content = `<ol start="7">${Array.from({ length: 8 }, (_, i) => `<li>${lines.slice(i * 10, i * 10 + 10).join(" ")} ${"续行 ".repeat(500)}</li>`).join("\n ")}</ol>`
          if (scenario === "rowspan") content += "合并单元格 ".repeat(1800)
          if (scenario === "images") content = `<div style="width:240px">${image}</div><div style="height:60px">${image}</div>`
          if (scenario === "hidden-image") content += '<div style="display:none"><img src="data:image/png;base64,invalid"></div>'
          const html = `<table><tbody><tr><td data-test-content ${scenario === "rowspan" ? 'rowspan="3"' : ""}>${content}</td><td>side</td></tr>${scenario === "rowspan" ? '<tr><td>next</td></tr><tr><td>end</td></tr>' : ""}</tbody></table>`
          const view = new PaginatedView(document.querySelector("#preview")!)
          try {
            const result = await view.render({ source: html,
              css: `@page{size:A5;margin:15mm}body{font:14px/21px sans-serif}table{width:100%;table-layout:fixed;border-collapse:collapse}td{padding:4px;border:1px solid}p,pre{margin:0}pre{white-space:pre-wrap}img{max-width:100%}div:first-child>img{width:100%}div:nth-child(2)>img{height:100%}ol{padding-left:30px}`,
              resourceMode: "error" })
            const doc = result.frame.contentDocument!
            const text = [...doc.querySelectorAll("[data-test-content]")].map(p => p.textContent).join("")
            const lists = [...doc.querySelectorAll<HTMLOListElement>("ol")]
            const markers = lists.flatMap(list => [...list.children].filter(li => li.tagName === "LI").map((li, i) => ({ ordinal: list.start + i, continued: li.hasAttribute("data-h2p-list-continuation") })))
            return { pages: result.pageCount, overflow: result.report.diagnostics.pageOverflow.count,
              scaled: result.report.diagnostics.decisions.some(d => d.code === "OVERSIZE_SCALED"),
              counts: tokens.map(t => text.split(t).length - 1),
              markers: markers.filter(m => !m.continued).map(m => m.ordinal),
              images: [...doc.querySelectorAll<HTMLImageElement>(".h2p-page img")].filter(n => n.getClientRects().length).map(n => { const r = n.getBoundingClientRect(); return r.width / r.height }),
              ids: [...doc.querySelectorAll("[id^=row-]")].map(n => n.id),
              captionCount: doc.querySelectorAll("#nested-caption").length,
              captionWithLastRow: !!doc.querySelector("#nested-caption")?.closest("table")?.querySelector("#row-79"),
              placeholders: doc.querySelectorAll("[data-h2p-cell-object]").length,
              continuations: doc.querySelectorAll("[data-h2p-span-continuation]").length }
          } finally { view.destroy() }
        }, { bundle, scenario })
        assert.equal(result.overflow, 0)
        assert.equal(result.scaled, false)
        assert.equal(result.placeholders, 0)
        if (scenario !== "images") assert.ok(result.counts.every(n => n === 1), JSON.stringify(result))
        if (scenario === "list") assert.deepEqual(result.markers, [7, 8, 9, 10, 11, 12, 13, 14])
        if (scenario === "nested-table") {
          assert.equal(result.images.length, 80)
          assert.equal(result.captionCount, 1)
          assert.equal(result.captionWithLastRow, true)
          assert.equal(new Set(result.ids).size, 80)
        }
        if (scenario === "images") assert.equal(result.images.length, 2)
        assert.ok(result.images.every(ratio => Math.abs(ratio - 4 / 3) < 0.01), JSON.stringify(result.images))
        if (scenario === "rowspan") assert.ok(result.continuations > 0)
      } finally { await page.close() }
    })
  }

  it("flows an over-height header once and keeps the bottom caption and footer with the final row", async () => {
    const page = await browser.newPage()
    try {
      await page.setContent('<!doctype html><main id="preview"></main>')
      const bundle = await readFile("dist/index.js", "utf8")
      const result = await page.evaluate(async bundle => {
        const url = URL.createObjectURL(new Blob([bundle], { type: "text/javascript" }))
        const { PaginatedView } = await import(url) as typeof import("../src/index.js")
        URL.revokeObjectURL(url)
        const view = new PaginatedView(document.querySelector("#preview")!)
        const header = "HEADERCONTENT ".repeat(600)
        try {
          const result = await view.render({ source: `<table><caption id="caption">TABLECAPTION</caption><thead id="header"><tr><th>${header}</th></tr></thead><tbody>${Array.from({ length: 70 }, (_, i) => `<tr><td>ROW${i}END</td></tr>`).join("")}</tbody><tfoot id="footer"><tr><td>TABLEFOOTER</td></tr></tfoot></table>`,
            css: '@page{size:A5;margin:15mm}body{font:14px/20px sans-serif}table{width:100%;border-collapse:collapse}td,th{padding:8px}thead th{font:18px/24px sans-serif;color:rgb(160,0,0)}caption{caption-side:bottom;padding:20px}tfoot td{padding:25px}' })
          const doc = result.frame.contentDocument!
          const captions = [...doc.querySelectorAll("#caption")]
          const footers = [...doc.querySelectorAll("#footer")]
          return { warnings: result.report.warnings, overflow: result.report.diagnostics.pageOverflow.count,
            captionCount: captions.length, footerCount: footers.length,
            finalPage: captions[0]?.closest(".h2p-page")?.textContent,
            footerSamePage: footers[0]?.closest(".h2p-page") === captions[0]?.closest(".h2p-page"),
            headerCount: doc.querySelectorAll("#header").length,
            headerText: [...doc.querySelectorAll("th")].map(n => n.textContent).join(""),
            headerFonts: [...doc.querySelectorAll("th")].map(n => doc.defaultView!.getComputedStyle(n).fontSize),
            pagesHaveRows: result.pages.every(p => p.querySelector("tr")) }
        } finally { view.destroy() }
      }, bundle)
      assert.equal(result.overflow, 0)
      assert.equal(result.headerCount, 1)
      assert.equal(result.headerText, "HEADERCONTENT ".repeat(600))
      assert.ok(result.headerFonts.every(font => font === "18px"))
      assert.equal(result.captionCount, 1)
      assert.equal(result.footerCount, 1)
      assert.equal(result.footerSamePage, true)
      assert.ok(result.finalPage?.includes("ROW69END"))
      assert.equal(result.pagesHaveRows, true)
      assert.ok(result.warnings.some(w => w.includes("表头")))
    } finally { await page.close() }
  })
})
