import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { after, before, describe, it } from "node:test"
import puppeteer, { type Browser } from "puppeteer-core"
import { chromiumExecutable } from "./support/chromium.js"

const items = (count: number) => Array.from({ length: count }, (_, i) =>
  `<p data-item="${i + 1}">${i === count - 2 ? "Longest label in the final row" : `Item ${i + 1}`}</p>`).join("")

describe("layout-preserving fragmentation", () => {
  let browser: Browser
  let bundle: string
  before(async () => {
    bundle = await readFile("dist/index.js", "utf8")
    browser = await puppeteer.launch({ executablePath: await chromiumExecutable(), headless: true })
  })
  after(async () => browser?.close())

  it("preserves transformed block bounds when reusing source styles", async () => {
    const page = await browser.newPage()
    try {
      await page.setContent("<!doctype html><main></main>")
      const result = await page.evaluate(async bundle => {
        const url = URL.createObjectURL(new Blob([bundle], { type: "text/javascript" }))
        const { PaginatedView } = await import(url) as typeof import("../src/index.js")
        const view = new PaginatedView(document.querySelector("main")!)
        try {
          const rendered = await view.render({
            source: '<p>Before</p><div id="rotated">Rotated block</div><p id="after">After</p>',
            css: '@page{size:A5;margin:12mm}p{margin:0}#rotated{width:100px;height:200px;transform:rotate(90deg) translateY(-100%);transform-origin:top left}',
            outline: false, oversizeMode: "error",
          })
          const doc = rendered.frame.contentDocument!
          const box = doc.getElementById("rotated")!.getBoundingClientRect()
          return { pages: rendered.pageCount, slots: doc.querySelectorAll(".h2p-transform-slot").length,
            width: box.width, height: box.height, gap: doc.getElementById("after")!.getBoundingClientRect().top - box.bottom,
            overflow: rendered.report.diagnostics.pageOverflow.count }
        } finally { view.destroy(); URL.revokeObjectURL(url) }
      }, bundle)
      assert.equal(result.pages, 1)
      assert.equal(result.slots, 1)
      assert.equal(result.width, 200)
      assert.equal(result.height, 100)
      assert.ok(result.gap >= -.75)
      assert.equal(result.overflow, 0)
    } finally { await page.close() }
  })

  it("keeps a heading with the beginning of a long paragraph in the available space", async () => {
    const page = await browser.newPage()
    try {
      await page.setContent("<!doctype html><main></main>")
      const result = await page.evaluate(async bundle => {
        const url = URL.createObjectURL(new Blob([bundle], { type: "text/javascript" }))
        const { PaginatedView } = await import(url) as typeof import("../src/index.js")
        URL.revokeObjectURL(url)
        const view = new PaginatedView(document.querySelector("main")!)
        try {
          const rendered = await view.render({
            source: `<div style="height:380px"></div><h2>Heading</h2><p>${Array.from({ length: 16 }, (_, i) => `Line ${i + 1}`).join("<br>")}</p>`,
            css: "@page{size:A5;margin:12mm}body{font:16px/24px sans-serif}h2,p{margin:0;font:inherit}h2{break-after:avoid}", outline: false,
          })
          return rendered.pages.map(page => page.querySelector(".h2p-page-body")!.textContent)
        } finally { view.destroy() }
      }, bundle)
      assert.ok(result[0]!.includes("HeadingLine 1"))
      assert.ok(result[1]!.includes("Line 16"))
    } finally { await page.close() }
  })

  for (const display of ["grid", "flex"]) {
    it(`remeasures continued ${display} items on alternating page widths`, async () => {
      const page = await browser.newPage()
      try {
        await page.setContent("<!doctype html><main></main>")
        const result = await page.evaluate(async ({ bundle, display }) => {
          const url = URL.createObjectURL(new Blob([bundle], { type: "text/javascript" }))
          const { PaginatedView } = await import(url) as typeof import("../src/index.js")
          const view = new PaginatedView(document.querySelector("main")!)
          const text = Array.from({ length: 100 }, (_, i) => `WORD_${i}_END alpha beta gamma. `).join("")
          try {
            const rendered = await view.render({ source: `<div class="layout"><p id="first">${text}</p><p id="second">${text}</p></div>`,
              css: `@page{size:A5;margin:15mm}@page:left{margin-left:35mm;margin-right:35mm}body{font:14px/20px sans-serif}.layout{display:${display};grid-template-columns:1fr 1fr}.layout>p{flex:1;min-width:0;margin:0}`,
              outline: false, oversizeMode: "error" })
            return { text: rendered.pages.map(page => page.textContent).join(""),
              ids: ["first", "second"].map(id => rendered.frame.contentDocument!.querySelectorAll(`#${id}`).length),
              widths: rendered.pages.map(page => page.querySelector(".layout>p")!.getBoundingClientRect().width),
              overflow: rendered.pages.flatMap(page => {
                const body = page.querySelector(".h2p-page-body")!.getBoundingClientRect()
                const range = document.createRange()
                range.selectNodeContents(page.querySelector(".layout")!)
                return [...range.getClientRects()].map(rect => Math.max(body.left - rect.left, rect.right - body.right))
              }) }
          } finally { view.destroy(); URL.revokeObjectURL(url) }
        }, { bundle, display })
        assert.ok(result.widths.length >= 3)
        assert.ok(result.widths[0]! > result.widths[1]! + 50)
        assert.ok(Math.abs(result.widths[0]! - result.widths[2]!) < 1)
        assert.ok(Math.max(...result.overflow) < 1)
        assert.deepEqual(result.ids, [1, 1])
        for (let i = 0; i < 100; i++) assert.equal(result.text.split(`WORD_${i}_END`).length - 1, 2)
      } finally { await page.close() }
    })

    it(`keeps consumed progress when ${display} groups change on a wider page`, async () => {
      const page = await browser.newPage()
      try {
        await page.setContent("<!doctype html><main></main>")
        const result = await page.evaluate(async ({ bundle, display }) => {
          const url = URL.createObjectURL(new Blob([bundle], { type: "text/javascript" }))
          const { PaginatedView } = await import(url) as typeof import("../src/index.js")
          const view = new PaginatedView(document.querySelector("main")!)
          const text = Array.from({ length: 45 }, (_, i) => `LINE_${i}_END`).join("<br>")
          try {
            const rendered = await view.render({ source: `<div class="layout"><p id="long">${text}</p><p id="tail">TAIL</p></div>`,
              css: `@page{size:A5;margin:12mm}@page:first{margin-left:40mm;margin-right:40mm}body{font:14px/20px sans-serif}.layout{display:${display};grid-template-columns:repeat(auto-fit,minmax(160px,1fr));flex-wrap:wrap}.layout>p{width:160px;flex:none;margin:0}`,
              outline: false, oversizeMode: "error" })
            return { text: rendered.pages.map(page => page.textContent).join(""), pages: rendered.pages.length,
              ids: ["long", "tail"].map(id => rendered.frame.contentDocument!.querySelectorAll(`#${id}`).length), warnings: rendered.report.warnings }
          } finally { view.destroy(); URL.revokeObjectURL(url) }
        }, { bundle, display })
        assert.ok(result.pages >= 2)
        assert.deepEqual(result.warnings, [])
        assert.deepEqual(result.ids, [1, 1])
        assert.equal(result.text.split("TAIL").length - 1, 1)
        for (let i = 0; i < 45; i++) assert.equal(result.text.split(`LINE_${i}_END`).length - 1, 1)
      } finally { await page.close() }
    })

    for (const media of ["img", "svg"]) for (const placement of ["", "margin-right:20px", "order:2", "delayed"]) {
      it(`emits a direct ${media} item once across ${display} continuation pages (${placement || "default"})`, async () => {
        const page = await browser.newPage()
        try {
          await page.setContent("<!doctype html><main></main>")
          const result = await page.evaluate(async ({ bundle, display, media, placement }) => {
            const url = URL.createObjectURL(new Blob([bundle], { type: "text/javascript" }))
            const { PaginatedView } = await import(url) as typeof import("../src/index.js")
            const view = new PaginatedView(document.querySelector("main")!)
            const canvas = document.createElement("canvas")
            canvas.width = 100; canvas.height = 100
            const style = placement === "delayed" ? "" : placement
            const object = media === "img" ? `<img id="figure" width="100" height="100" style="${style}" src="${canvas.toDataURL()}">`
              : `<svg id="figure" width="100" height="100" viewBox="0 0 100 100" style="${style}"><rect width="100" height="100" fill="red"/></svg>`
            const lines = Array.from({ length: 80 }, (_, i) => `LINE_${i}_END`).join("<br>")
            try {
              const rendered = await view.render({ source: `${placement === "delayed" ? '<div style="height:640px"></div>' : ""}<div class="layout">${object}<p>${lines}</p></div>`,
                css: `@page{size:A5;margin:12mm}body{font:16px/24px sans-serif}.layout{display:${display};grid-template-columns:${placement ? 120 : 100}px 1fr;gap:10px;align-items:start}.layout>:first-child{flex:none;width:100px}.layout>p{min-width:0;flex:1;margin:0}`, outline: false, oversizeMode: "error" })
              return { pages: rendered.pages.length, warnings: rendered.report.warnings,
                media: rendered.pages.map(page => page.querySelectorAll(media).length),
                ids: rendered.pages.flatMap(page => [...page.querySelectorAll("#figure")]).length,
                text: rendered.pages.map(page => page.textContent).join(""),
                left: rendered.pages.map(page => page.querySelector(".layout>p")!.getBoundingClientRect().left) }
            } finally { view.destroy(); URL.revokeObjectURL(url) }
          }, { bundle, display, media, placement })
          assert.ok(result.pages > 2)
          assert.deepEqual(result.warnings, [])
          const first = placement === "delayed" ? 1 : 0
          assert.deepEqual(result.media, Array.from({ length: result.pages }, (_, i) => i === first ? 1 : 0))
          assert.equal(result.ids, 1)
          assert.ok(result.left.every(left => Math.abs(left - result.left[0]!) < 1))
          for (let i = 0; i < 80; i++) assert.equal(result.text.split(`LINE_${i}_END`).length - 1, 1)
        } finally { await page.close() }
      })
    }

    it(`keeps nested headings with following content in ${display} columns`, async () => {
      const page = await browser.newPage()
      try {
        await page.setContent("<!doctype html><main></main>")
        const result = await page.evaluate(async ({ bundle, display }) => {
          const url = URL.createObjectURL(new Blob([bundle], { type: "text/javascript" }))
          const { PaginatedView } = await import(url) as typeof import("../src/index.js")
          const view = new PaginatedView(document.querySelector("main")!)
          const lines = Array.from({ length: 80 }, (_, i) => `LINE_${i}_END`).join("<br>")
          const results = []
          try {
            for (const edge of ["after", "before"]) {
              const rendered = await view.render({ source: `<div class="layout"><div><div data-spacer style="height:670px"></div><section>\n<h3 id="heading" style="break-after:${edge === "after" ? "avoid" : "auto"}">HEADING</h3>\n<p id="next" style="break-before:${edge === "before" ? "avoid" : "auto"}">KEEPME</p>\n</section></div><p>${lines}</p></div>`,
                css: `@page{size:A5;margin:12mm}body{font:16px/24px sans-serif}p,h3{margin:0;font:inherit}.layout{display:${display};grid-template-columns:100px 1fr;gap:10px;align-items:start}.layout>:first-child{width:100px;flex:none}.layout>p{flex:1;min-width:0}`, outline: false, oversizeMode: "error" })
              const doc = rendered.frame.contentDocument!
              results.push({ heading: doc.getElementById("heading")!.closest<HTMLElement>(".h2p-page")!.dataset.pageNumber,
                next: doc.getElementById("next")!.closest<HTMLElement>(".h2p-page")!.dataset.pageNumber,
                spacers: doc.querySelectorAll(".h2p-page [data-spacer]").length, warnings: rendered.report.warnings,
                text: rendered.pages.map(page => page.textContent).join("") })
            }
            return results
          } finally { view.destroy(); URL.revokeObjectURL(url) }
        }, { bundle, display })
        for (const entry of result) {
          assert.equal(entry.heading, "2")
          assert.equal(entry.next, entry.heading)
          assert.equal(entry.spacers, 1)
          assert.deepEqual(entry.warnings, [])
          assert.equal(entry.text.split("HEADING").length - 1, 1)
          assert.equal(entry.text.split("KEEPME").length - 1, 1)
        }
      } finally { await page.close() }
    })

    it(`continues mixed ${display} columns without scaling or losing figures and table rows`, async () => {
      const page = await browser.newPage()
      try {
        await page.setContent("<!doctype html><main></main>")
        const result = await page.evaluate(async ({ bundle, display }) => {
          const url = URL.createObjectURL(new Blob([bundle], { type: "text/javascript" }))
          const { PaginatedView } = await import(url) as typeof import("../src/index.js")
          const view = new PaginatedView(document.querySelector("main")!)
          const canvas = document.createElement("canvas")
          canvas.width = 160; canvas.height = 120
          const rows = Array.from({ length: 24 }, (_, i) => `<tr id="row-${i}"><td>ROW_${i}_END</td><td>${i}</td></tr>`).join("")
          const lines = Array.from({ length: 100 }, (_, i) => `LINE_${i}_END`).join("<br>")
          const source = `<div class="layout"><div data-side="left"><p>${lines}</p></div><div data-side="right"><p>INTRO</p><figure id="figure"><img src="${canvas.toDataURL()}"><figcaption>FIGURE_CAPTION</figcaption></figure><table id="data"><caption>TABLE_CAPTION</caption><thead><tr><th>Label</th><th>Value</th></tr></thead><tbody>${rows}</tbody></table><p>TAIL</p></div></div>`
          try {
            const rendered = await view.render({ source, outline: false, oversizeMode: "error",
              css: `@page{size:A5;margin:12mm}body{font:16px/24px sans-serif}.layout{display:${display};grid-template-columns:40% 60%}.layout>[data-side]{min-width:0}.layout>[data-side=left]{${display === "flex" ? "width:40%;flex:none" : ""}}.layout>[data-side=right]{flex:1}p{margin:0}figure{display:flex;flex-direction:column;break-inside:avoid;margin:0}img{width:100%;height:auto}table{width:100%;border-collapse:collapse}td,th{height:28px;padding:0}` })
            const doc = rendered.frame.contentDocument!
            return { text: rendered.pages.map(page => page.textContent).join(""), pages: rendered.pages.length,
              overflow: rendered.report.diagnostics.pageOverflow.count, warnings: rendered.report.warnings,
              figures: doc.querySelectorAll("#figure").length, images: doc.querySelectorAll(".h2p-page img").length,
              captionWithImage: !!doc.querySelector("figcaption")?.parentElement?.querySelector("img"),
              rows: [...doc.querySelectorAll("tbody tr")].map(row => row.id),
              widths: [...doc.querySelectorAll<HTMLElement>('[data-side="right"]')].map(node => node.getBoundingClientRect().width),
              imageRatio: (() => { const rect = doc.querySelector("img")!.getBoundingClientRect(); return rect.width / rect.height })() }
          } finally { view.destroy(); URL.revokeObjectURL(url) }
        }, { bundle, display })
        assert.ok(result.pages > 2)
        assert.equal(result.overflow, 0)
        assert.deepEqual(result.warnings, [])
        assert.equal(result.figures, 1)
        assert.equal(result.images, 1)
        assert.equal(result.captionWithImage, true)
        assert.ok(Math.abs(result.imageRatio - 4 / 3) < .01)
        assert.deepEqual(result.rows, Array.from({ length: 24 }, (_, i) => `row-${i}`))
        assert.ok(result.widths.every(width => Math.abs(width - result.widths[0]!) < 1))
        for (let i = 0; i < 100; i++) assert.equal(result.text.split(`LINE_${i}_END`).length - 1, 1)
        assert.equal(result.text.split("TABLE_CAPTION").length - 1, 1)
        assert.equal(result.text.split("TAIL").length - 1, 1)
      } finally { await page.close() }
    })

    it(`honors forced and avoided boundaries inside ${display}`, async () => {
      const page = await browser.newPage()
      try {
        await page.setContent("<!doctype html><main></main>")
        const result = await page.evaluate(async ({ bundle, display }) => {
          const url = URL.createObjectURL(new Blob([bundle], { type: "text/javascript" }))
          const { PaginatedView } = await import(url) as typeof import("../src/index.js")
          const view = new PaginatedView(document.querySelector("main")!)
          try {
            const rendered = await view.render({
              source: '<div class="layout"><p>FIRST</p><p style="break-before:page;break-after:right">SECOND</p><p>THIRD</p></div><p>TAIL</p>',
              css: `@page{size:A5;margin:12mm}.layout{display:${display};flex-direction:column}p{margin:0;font:16px/24px sans-serif}`, outline: false,
            })
            const forced = rendered.pages.map(page => page.querySelector(".h2p-page-body")!.textContent)
            const kept = await view.render({
              source: '<div style="height:620px"></div><div class="layout"><p style="break-after:avoid">KEEP</p><p>TOGETHER</p><p>LAST</p></div>',
              css: `@page{size:A5;margin:12mm}.layout{display:${display};flex-direction:column}p{margin:0;font:16px/48px sans-serif}`, outline: false,
            })
            return { forced, kept: kept.pages.map(page => page.querySelector(".h2p-page-body")!.textContent) }
          } finally { view.destroy(); URL.revokeObjectURL(url) }
        }, { bundle, display })
        assert.deepEqual(result.forced, ["FIRST", "SECOND", "THIRDTAIL"])
        assert.deepEqual(result.kept, ["", "KEEPTOGETHERLAST"])
      } finally { await page.close() }
    })

    it(`splits long parallel ${display} items with complete text and stable columns`, async () => {
      const page = await browser.newPage()
      try {
        await page.setContent("<!doctype html><main></main>")
        const result = await page.evaluate(async ({ bundle, display }) => {
          const url = URL.createObjectURL(new Blob([bundle], { type: "text/javascript" }))
          const { PaginatedView } = await import(url) as typeof import("../src/index.js")
          const view = new PaginatedView(document.querySelector("main")!)
          const text = Array.from({ length: 60 }, (_, i) => `Line ${i + 1}`).join("<br>")
          try {
            const rendered = await view.render({
              source: `<div style="height:380px"></div><div class="layout"><p id="left" data-side="left">LEFT</p><p id="right" data-side="right">${text}</p></div>`,
              css: `@page{size:A5;margin:12mm}body{font:16px/24px sans-serif}.layout{display:${display};grid-template-columns:100px 1fr;gap:10px;align-items:start}.layout>p{margin:0}.layout>p:first-child{width:100px;flex:none}.layout>p:last-child{flex:1;min-width:0}`, outline: false, oversizeMode: "error",
            })
            const doc = rendered.frame.contentDocument!
            return { pages: rendered.pages.map(page => page.querySelector(".h2p-page-body")!.textContent),
              ids: [doc.querySelectorAll("#left").length, doc.querySelectorAll("#right").length],
              fragments: [...doc.querySelectorAll<HTMLElement>('[data-side="right"]')].map(node => ({text:node.textContent, width:node.getBoundingClientRect().width, left:node.getBoundingClientRect().left-node.parentElement!.getBoundingClientRect().left})),
              overflow: rendered.report.diagnostics.pageOverflow.count }
          } finally { view.destroy(); URL.revokeObjectURL(url) }
        }, { bundle, display })
        assert.ok(result.pages[0]!.includes("LEFTLine 1"))
        assert.equal(result.overflow, 0)
        assert.deepEqual(result.ids, [1, 1])
        assert.equal(result.fragments.map(fragment => fragment.text).join(""), Array.from({length:60},(_,i)=>`Line ${i+1}`).join(""))
        assert.ok(result.fragments.every(fragment => Math.abs(fragment.left - 110) < 1 && Math.abs(fragment.width - result.fragments[0]!.width) < 1))
      } finally { await page.close() }
    })
  }

  for (const layout of ["block", "grid", "nested", "columns", "span", "rtl", "flex", "reverse", "wrap"] as const) {
    it(`uses remaining space without changing ${layout} item geometry or order`, async () => {
      const page = await browser.newPage()
      try {
        await page.setContent("<!doctype html><main></main>")
        await page.addScriptTag({ content: "window.__name = (value) => value" })
        const result = await page.evaluate(async ({ bundle, layout, rows }) => {
          const extra = {
            block: ".layout>p{display:flex}",
            grid: ".layout{display:grid}",
            nested: ".layout,.inner{display:grid}",
            span: ".layout{display:grid;grid-template-columns:1fr 1fr;column-gap:8px}.layout>p:first-child{grid-row:span 2}",
            rtl: ".layout{display:grid;direction:rtl;grid-template-columns:max-content minmax(0,1fr);column-gap:8px}",
            columns: ".layout{display:grid;grid-template-columns:max-content minmax(0,1fr);column-gap:8px}",
            flex: ".layout{display:flex;flex-direction:column}",
            reverse: ".layout{display:flex;flex-direction:column-reverse}",
            wrap: ".layout{display:flex;flex-wrap:wrap;gap:0 8px}.layout>p{width:220px}",
          }[layout]
          const css = `@page{size:A5;margin:12mm}body{font:16px/24px sans-serif}p,h4{margin:0}h4{font:16px/24px sans-serif}${extra}`
          const html = `<div style="height:380px"></div><h4>Heading</h4><div class="layout">${layout === "nested" ? `<div class="inner">${rows}</div>` : rows}</div>`
          const reference = document.createElement("iframe")
          reference.style.cssText = "position:absolute;left:-10000px;width:124mm"
          document.body.append(reference)
          reference.contentDocument!.open()
          reference.contentDocument!.write(`<style>html,body{margin:0;padding:0}${css}</style>${html}`)
          reference.contentDocument!.close()
          await reference.contentDocument!.fonts.ready
          const measure = (doc: Document) => [...doc.querySelectorAll<HTMLElement>("[data-item]")].map(node => {
            const rect = node.getBoundingClientRect(), parent = node.parentElement!.getBoundingClientRect()
            return { id: node.dataset.item!, text: node.textContent, width: rect.width, left: rect.left - parent.left, top: rect.top,
              page: Number(node.closest<HTMLElement>(".h2p-page")?.dataset.pageNumber ?? 0) }
          })
          const expected = measure(reference.contentDocument!)
          const url = URL.createObjectURL(new Blob([bundle], { type: "text/javascript" }))
          const { PaginatedView } = await import(url) as typeof import("../src/index.js")
          URL.revokeObjectURL(url)
          const view = new PaginatedView(document.querySelector("main")!)
          try {
            const rendered = await view.render({ source: html, css, outline: false, oversizeMode: "error" })
            const doc = rendered.frame.contentDocument!
            return { expected, actual: measure(doc), overflow: rendered.report.diagnostics.pageOverflow.count,
              displays: [...doc.querySelectorAll(".layout")].map(node => doc.defaultView!.getComputedStyle(node).display) }
          } finally { view.destroy(); reference.remove() }
        }, { bundle, layout, rows: items(["columns", "span", "rtl", "wrap"].includes(layout) ? 32 : 16) })
        assert.ok(result.actual.some(item => item.page === 1), "first page has room for complete items")
        assert.equal(result.overflow, 0)
        assert.equal(result.actual.length, result.expected.length)
        for (const expected of result.expected) {
          const actual = result.actual.find(item => item.id === expected.id)!
          assert.equal(actual.text, expected.text)
          assert.ok(Math.abs(actual.width - expected.width) < 1, `item ${expected.id} width changed`)
          assert.ok(Math.abs(actual.left - expected.left) < 1, `item ${expected.id} column changed`)
        }
        const visualOrder = (items: typeof result.actual) => [...items]
          .sort((a, b) => a.page - b.page || a.top - b.top || a.left - b.left).map(item => item.id)
        assert.deepEqual(visualOrder(result.actual), visualOrder(result.expected))
        assert.ok(result.displays.every(display => display === (layout === "block" ? "block" : ["grid", "nested", "columns", "span", "rtl"].includes(layout) ? "grid" : "flex")))
      } finally { await page.close() }
    })
  }
})
