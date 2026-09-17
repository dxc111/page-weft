import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { it } from "node:test"
import puppeteer from "puppeteer-core"
import { chromiumExecutable } from "./support/chromium.js"
import { electricityExample } from "../docs/src/playground/electricity-example.js"
import data from "../docs/src/playground/samples/electricity-data.js"

it("preserves the OWID snapshot across styled merged and nested table pages", { timeout: 120_000 }, async () => {
  assert.equal(data.rows.length, 120)
  assert.equal(new Set(data.rows.map(row => `${row[1]}-${row[4]}`)).size, 120)
  assert.ok(data.rows.every(row => row.length === data.columns.length && row.slice(4).every(Number.isFinite)))
  const browser = await puppeteer.launch({ executablePath: await chromiumExecutable(), headless: true })
  try {
    const page = await browser.newPage()
    await page.setContent('<!doctype html><main></main>')
    const result = await page.evaluate(async ({ bundle, request }) => {
      const url = URL.createObjectURL(new Blob([bundle], { type: "text/javascript" }))
      const { PaginatedView } = await import(url) as typeof import("../src/index.js")
      URL.revokeObjectURL(url)
      const source = new DOMParser().parseFromString(request.source as string, "text/html")
      const expected = [...source.querySelectorAll<HTMLTableCellElement>("td,th")].map((cell, i) => {
        cell.dataset.qaCell = String(i)
        const copy = cell.cloneNode(true) as Element
        copy.querySelectorAll("table").forEach(table => table.remove())
        return { id: String(i), text: copy.textContent?.replace(/\s/g, "") ?? "", span: cell.colSpan }
      })
      const view = new PaginatedView(document.querySelector("main")!)
      try {
        const rendered = await view.render({ ...request, source: source.body.innerHTML }, { timeoutMs: 90_000 })
        const doc = rendered.frame.contentDocument!
        const fragments = [...doc.querySelectorAll<HTMLTableCellElement>("[data-qa-cell]")]
        const invalid = expected.filter(cell => {
          const parts = fragments.filter(part => part.dataset.qaCell === cell.id)
          const texts = parts.map(part => {
            const copy = part.cloneNode(true) as Element
            copy.querySelectorAll("table").forEach(table => table.remove())
            return copy.textContent?.replace(/\s/g, "") ?? ""
          })
          const textMatches = parts.some(part => part.closest("thead"))
            ? texts.every(text => text === cell.text)
            : texts.join("") === cell.text
          return !parts.length || !textMatches || parts.some(part => part.colSpan !== cell.span)
        })
        const outside = fragments.filter(cell => {
          const body = cell.closest(".h2p-page-body")!.getBoundingClientRect(), rect = cell.getBoundingClientRect()
          return rect.left < body.left - 1 || rect.right > body.right + 1 || rect.top < body.top - 1 || rect.bottom > body.bottom + 1
        })
        const tables = [...doc.querySelectorAll<HTMLTableElement>("table")].filter(table => !table.parentElement?.closest("table"))
        return {
          invalid, outside: outside.length, cells: expected.length,
          overflow: rendered.report.diagnostics.pageOverflow.count,
          scaled: rendered.report.diagnostics.decisions.some(decision => decision.code === "OVERSIZE_SCALED"),
          headers: tables.every(table => !!table.tHead),
          footers: doc.querySelectorAll("tfoot").length,
          continuations: doc.querySelectorAll("[data-h2p-span-continuation]").length,
          images: [...doc.images].map(img => ({ loaded: img.complete && img.naturalWidth > 0, ratio: img.width / img.height })),
          colors: new Set(fragments.map(cell => doc.defaultView!.getComputedStyle(cell).backgroundColor)).size,
          geometry: rendered.report.diagnostics.pageGeometry.pages,
        }
      } finally { view.destroy() }
    }, { bundle: await readFile("dist/index.js", "utf8"), request: electricityExample.request })
    assert.equal(result.cells, 681)
    assert.deepEqual(result.invalid, [])
    assert.equal(result.outside, 0)
    assert.equal(result.overflow, 0)
    assert.equal(result.scaled, false)
    assert.equal(result.headers, true)
    assert.equal(result.footers, 2)
    assert.ok(result.continuations > 0)
    assert.equal(result.images.length, 12)
    assert.ok(result.images.every(img => img.loaded && Math.abs(img.ratio - 116 / 32) < .01))
    assert.ok(result.colors > 15)
    assert.ok(result.geometry?.some(page => page.width === 297 && page.height === 210))
    assert.ok(result.geometry?.some(page => page.width === 210 && page.height === 297))
  } finally { await browser.close() }
})
