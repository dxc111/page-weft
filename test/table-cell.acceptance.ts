import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { before, after, describe, it } from "node:test"
import puppeteer, { type Browser } from "puppeteer-core"
import { build } from "esbuild"
import { chromiumExecutable } from "./support/chromium.js"

describe("rich table cells and image readiness", () => {
  let browser: Browser
  before(async () => { browser = await puppeteer.launch({ executablePath: await chromiumExecutable(), headless: true }) })
  after(async () => { await browser?.close() })

  it("copies only selected body rows and preserves span and section boundaries", async () => {
    const bundle = await build({ entryPoints: ["test/support/table-fragment-check.ts"], bundle: true, write: false, format: "esm" })
    const page = await browser.newPage()
    try {
      const result = await page.evaluate(async code => {
        const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }))
        try { return (await import(url)).checkTableFragments() }
        finally { URL.revokeObjectURL(url) }
      }, bundle.outputFiles[0]!.text)
      assert.equal(result.slices, 15)
      assert.equal(result.copiedRows, 2)
    } finally { await page.close() }
  })

  it("packs width-scaled table rows using each page's available height", async () => {
    const page = await browser.newPage()
    try {
      await page.setContent('<!doctype html><main></main>')
      const results = await page.evaluate(async bundle => {
        const url = URL.createObjectURL(new Blob([bundle], { type: "text/javascript" }))
        const { PaginatedView } = await import(url) as typeof import("../src/index.js")
        const view = new PaginatedView(document.querySelector("main")!)
        try {
          const results = []
          for (const count of [2, 120]) {
            const rendered = await view.render({ source: `<table><thead><tr><th>Year</th><th>Generation</th></tr></thead><tbody>${
              Array.from({ length: count }, (_, i) => `<tr data-row="${i}"><td>ROW${i}END</td><td>7779.1</td></tr>`).join("")
            }</tbody><tfoot><tr><td colspan="2">END</td></tr></tfoot></table>`,
            css: '@page{size:A5;margin:18mm 17mm}@page:left{margin-right:35mm}body{margin:0;font:14px/20px Arial}table{min-width:460px;width:100%;border-collapse:collapse}th,td{border:1px solid;padding:6px}',
            oversizeMode: "scale" })
            const doc = rendered.frame.contentDocument!
            results.push({ count, pages: rendered.pageCount, overflow: rendered.report.diagnostics.pageOverflow.count,
              rows: [...doc.querySelectorAll<HTMLElement>('[data-row]')].map(row => Number(row.dataset.row)),
              scales: [...doc.querySelectorAll<HTMLElement>('[data-h2p-scale]')].map(node => Number(node.dataset.h2pScale)),
              headers: doc.querySelectorAll('thead').length, footers: doc.querySelectorAll('tfoot').length,
              footerWithLastRow: !!doc.querySelector('tfoot')?.closest('table')?.querySelector(`[data-row="${count - 1}"]`),
              remainingRows: [...doc.querySelectorAll('table')].slice(0, -1).map(table =>
                (table.closest('.h2p-page-body')!.getBoundingClientRect().bottom - table.getBoundingClientRect().bottom) /
                table.tBodies[0]!.rows[0]!.getBoundingClientRect().height),
              bounds: [...doc.querySelectorAll('table')].map(table => {
                const box = table.getBoundingClientRect(), body = table.closest('.h2p-page-body')!.getBoundingClientRect()
                return box.left >= body.left - 1 && box.right <= body.right + 1 && box.bottom <= body.bottom + 1
              }) })
          }
          return results
        } finally { view.destroy(); URL.revokeObjectURL(url) }
      }, await readFile("dist/index.js", "utf8"))
      for (const result of results) {
        assert.equal(result.overflow, 0)
        assert.deepEqual(result.rows, Array.from({ length: result.count }, (_, i) => i))
        assert.equal(result.headers, result.pages)
        assert.equal(result.footers, 1)
        assert.equal(result.footerWithLastRow, true)
        assert.ok(result.bounds.every(Boolean))
        assert.ok(result.remainingRows.every(rows => rows < 2), JSON.stringify(result.remainingRows))
        assert.ok(result.scales.every(scale => scale > 0.7 && scale < 1))
        if (result.count === 2) assert.equal(result.pages, 1)
        else {
          assert.ok(result.pages > 1 && result.pages < 10, `${result.pages} pages for 120 short rows`)
          assert.ok(new Set(result.scales).size > 1, "Left-page margins must change the scale")
        }
      }
    } finally { await page.close() }
  })

  it("retains width-scaling limits and page footnotes", async () => {
    const page = await browser.newPage()
    try {
      await page.setContent('<!doctype html><main></main>')
      const result = await page.evaluate(async bundle => {
        const url = URL.createObjectURL(new Blob([bundle], { type: "text/javascript" }))
        const { PaginatedView, PageweftError } = await import(url) as typeof import("../src/index.js")
        const view = new PaginatedView(document.querySelector("main")!)
        const source = '<table><tbody><tr><td>First <span class="note">NOTE_BODY</span></td><td>7779.1</td></tr><tr><td>Second</td><td>8534.3</td></tr></tbody></table>'
        const css = '@page{size:A5;margin:18mm 17mm}body{font:14px/20px Arial}table{min-width:460px;width:100%;border-collapse:collapse}td{padding:6px}.note{float:footnote}'
        try {
          const errors = []
          for (const options of [{ oversizeMode: "error" as const }, { minScale: .96 }]) {
            try { await view.render({ source, css, ...options }); errors.push("accepted") }
            catch (error) { errors.push(error instanceof PageweftError ? error.code : "unknown") }
          }
          const overflow = await view.render({ source, css, oversizeMode: "overflow" })
          const unscaled = !overflow.report.diagnostics.decisions.some(d => d.code === "OVERSIZE_SCALED")
          const rendered = await view.render({ source, css, minScale: .9 })
          const doc = rendered.frame.contentDocument!
          const notes = [...doc.querySelectorAll('.h2p-footnote-body')].map(n => n.textContent)
          const noteWithAnchor = doc.querySelector('[data-h2p-footnote-ref]')?.closest('.h2p-page') ===
            doc.querySelector('.h2p-footnote-body')?.closest('.h2p-page')
          const annotated = await view.render({ source: source.replace('<span class="note">NOTE_BODY</span>', '') +
            '<p data-pageweft-annotation-ref="note">Anchor</p><aside id="note" data-pageweft-annotation>Comment</aside>',
          css, minScale: .9, annotations: { reserveEmptyColumn: false } })
          return { errors, unscaled, pages: rendered.pageCount, overflow: rendered.report.diagnostics.pageOverflow.count,
            notes, noteWithAnchor, annotationScales: [...annotated.frame.contentDocument!.querySelectorAll<HTMLElement>('[data-h2p-scale]')]
              .map(node => Number(node.dataset.h2pScale)) }
        } finally { view.destroy(); URL.revokeObjectURL(url) }
      }, await readFile("dist/index.js", "utf8"))
      assert.ok(result.annotationScales.length > 0 && result.annotationScales.every(scale => scale >= .9), JSON.stringify(result.annotationScales))
      const { annotationScales: _, ...rest } = result
      assert.deepEqual(rest, { errors: ["CONTENT_OVERSIZE", "CONTENT_OVERSIZE"], unscaled: true,
        pages: 1, overflow: 0, notes: ["NOTE_BODY"], noteWithAnchor: true })
    } finally { await page.close() }
  })

  it("shares connected-source keep rules across table, grid and flex flows", async () => {
    const page = await browser.newPage()
    try {
      await page.setContent('<!doctype html><main></main>')
      const result = await page.evaluate(async bundle => {
        const url = URL.createObjectURL(new Blob([bundle], { type: "text/javascript" }))
        const { PaginatedView } = await import(url) as typeof import("../src/index.js")
        const view = new PaginatedView(document.querySelector("main")!)
        const results = []
        try {
          for (const layout of ["table", "grid", "flex"]) {
            const paragraphs = [0, 1].map(index => `<p class="keep" id="keep-${index}">${Array.from({ length: 22 }, (_, line) => `P${index}L${line}END`).join("<br>")}</p>`).join("")
            const source = layout === "table" ? `<table><tbody><tr><td>${paragraphs}</td><td>Side</td></tr></tbody></table>`
              : `<div class="layout"><div>${paragraphs}</div><div>Side</div></div>`
            const rendered = await view.render({ source, outline: false, oversizeMode: "error",
              css: `@page{size:A5;margin:15mm}body{font:14px/20px sans-serif}table{width:100%;table-layout:fixed;border-collapse:collapse}td{padding:0;vertical-align:top}.layout{display:${layout};grid-template-columns:1fr 1fr}.layout>div{flex:1;min-width:0}.keep{margin:0;break-inside:avoid}` })
            results.push({ layout, pages: rendered.pages.length, text: rendered.pages.map(page => page.textContent).join(""),
              fragments: rendered.pages.flatMap(page => [...page.querySelectorAll(".keep")].map(node => ({ id: node.id, height: node.getBoundingClientRect().height }))),
              warnings: rendered.report.warnings })
          }
          return results
        } finally { view.destroy(); URL.revokeObjectURL(url) }
      }, await readFile("dist/index.js", "utf8"))
      for (const entry of result) {
        assert.equal(entry.pages, 2, entry.layout)
        assert.deepEqual(entry.fragments, [{ id: "keep-0", height: 440 }, { id: "keep-1", height: 440 }], entry.layout)
        assert.deepEqual(entry.warnings, [])
        for (let p = 0; p < 2; p++) for (let line = 0; line < 22; line++) {
          assert.equal(entry.text.split(`P${p}L${line}END`).length - 1, 1, entry.layout)
        }
      }
    } finally { await page.close() }
  })

  it("keeps ordinary table trial cloning linear while preserving row order and the final footer", async () => {
    const page = await browser.newPage()
    try {
      await page.evaluateOnNewDocument(() => {
        const state = Object.assign(window, { tableRowsCloned: 0 })
        const cloneNode = Node.prototype.cloneNode
        Node.prototype.cloneNode = function(deep?: boolean) {
          if (this instanceof HTMLTableRowElement) state.tableRowsCloned++
          else if (deep && this instanceof Element) state.tableRowsCloned += this.querySelectorAll("tr").length
          return cloneNode.call(this, deep)
        }
      })
      await page.setContent('<!doctype html><main></main>')
      const result = await page.evaluate(async bundle => {
        const url = URL.createObjectURL(new Blob([bundle], { type: "text/javascript" }))
        const { PaginatedView } = await import(url) as typeof import("../src/index.js")
        URL.revokeObjectURL(url)
        const view = new PaginatedView(document.querySelector("main")!)
        try {
          const rendered = await view.render({ source: `<table><thead><tr><th>Header</th></tr></thead><tbody>${
            Array.from({ length: 120 }, (_, index) => `<tr data-row="${index}"><td>ROW${index}END</td></tr>`).join("")
          }</tbody><tfoot><tr><td>Footer</td></tr></tfoot></table>`,
          css: '@page{size:A4;margin:15mm}body{font:12px/16px sans-serif}table{width:100%;border-collapse:collapse}td,th{height:5mm;padding:0;border:1px solid}' })
          const doc = rendered.frame.contentDocument!
          return { pages: rendered.pageCount, overflow: rendered.report.diagnostics.pageOverflow.count,
            cloned: (rendered.frame.contentWindow as Window & { tableRowsCloned: number }).tableRowsCloned,
            rows: [...doc.querySelectorAll<HTMLElement>('[data-row]')].map(row => Number(row.dataset.row)),
            headers: doc.querySelectorAll('thead').length,
            footers: doc.querySelectorAll('tfoot').length,
            lastRowWithFooter: !!doc.querySelector('tfoot')?.closest('.h2p-page')?.querySelector('[data-row="119"]') }
        } finally { view.destroy() }
      }, await readFile("dist/index.js", "utf8"))
      assert.ok(result.pages > 1)
      assert.equal(result.overflow, 0)
      assert.deepEqual(result.rows, Array.from({ length: 120 }, (_, index) => index))
      assert.equal(result.headers, result.pages)
      assert.equal(result.footers, 1)
      assert.equal(result.lastRowWithFooter, true)
      assert.ok(result.cloned > 0 && result.cloned < 1200, `cloned ${result.cloned} rows for a 120-row table`)
    } finally { await page.close() }
  })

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

  it("preserves the same table shell contract for ordinary and nested row fragments", async () => {
    const page = await browser.newPage()
    try {
      await page.setContent('<!doctype html><main id="preview"></main>')
      const bundle = await readFile("dist/index.js", "utf8")
      for (const nested of [false, true]) {
        const result = await page.evaluate(async ({ bundle, nested }) => {
          const url = URL.createObjectURL(new Blob([bundle], { type: "text/javascript" }))
          const { PaginatedView } = await import(url) as typeof import("../src/index.js")
          URL.revokeObjectURL(url)
          const rows = Array.from({ length: 24 }, (_, i) => `<tr id="row-${i}"><td>ROW_${i}_END</td><td>Value</td></tr>`)
          const table = `<table class="sample" id="table"><caption id="caption">CAPTION</caption>` +
            '<colgroup id="columns"><col id="column" style="width:60%"><col></colgroup>' +
            '<thead id="header"><tr><th id="heading">HEAD</th><th>Value</th></tr></thead>' +
            `<tbody id="body-a">${rows.slice(0, 12).join('')}</tbody><tbody id="body-b">${rows.slice(12).join('')}</tbody>` +
            '<tfoot id="footer"><tr><td colspan="2">FOOTER</td></tr></tfoot></table>'
          const view = new PaginatedView(document.querySelector("#preview")!)
          try {
            const rendered = await view.render({ source: nested ? `<table><tbody><tr><td>${table}</td></tr></tbody></table>` : table,
              css: '@page{size:A5;margin:15mm}table{width:100%;table-layout:fixed;border-collapse:collapse}.sample td{height:25mm}.sample caption{caption-side:bottom}th,td{padding:2mm}.sample>tfoot~tbody{color:rgb(160,0,0)}.sample>caption~thead{background-color:rgb(200,220,240)}' })
            const output = rendered.frame.contentDocument!.querySelector('.h2p-output')!
            const fragments = [...output.querySelectorAll<HTMLTableElement>('.sample')]
            const text = output.textContent!
            return { overflow: rendered.report.diagnostics.pageOverflow.count,
              fragments: fragments.length, headers: fragments.filter(table => table.tHead).length,
              finalBodyColor: getComputedStyle(fragments.at(-1)!.tBodies[0]!).color,
              finalHeadBackground: getComputedStyle(fragments.at(-1)!.tHead!).backgroundColor,
              caption: fragments.flatMap((table, i) => table.caption ? [i] : []),
              footer: fragments.flatMap((table, i) => table.tFoot ? [i] : []),
              ids: [...output.querySelectorAll('[id]')].map(node => node.id),
              tokens: rows.map((_, i) => text.split(`ROW_${i}_END`).length - 1),
              placeholders: output.querySelectorAll('[data-h2p-cell-object]').length }
          } finally { view.destroy() }
        }, { bundle, nested })
        assert.equal(result.overflow, 0)
        assert.ok(result.fragments > 1)
        assert.equal(result.headers, result.fragments)
        assert.equal(result.finalBodyColor, nested ? "rgb(160, 0, 0)" : "rgb(0, 0, 0)")
        assert.equal(result.finalHeadBackground, nested ? "rgb(200, 220, 240)" : "rgba(0, 0, 0, 0)")
        assert.deepEqual(result.caption, [result.fragments - 1])
        assert.deepEqual(result.footer, [result.fragments - 1])
        assert.ok(result.tokens.every(count => count === 1))
        assert.equal(result.placeholders, 0)
        assert.deepEqual(result.ids.sort(), ['table', 'caption', 'columns', 'column', 'header', 'heading', 'body-a', 'body-b', 'footer',
          ...Array.from({ length: 24 }, (_, i) => `row-${i}`)].sort())
      }
    } finally { await page.close() }
  })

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
