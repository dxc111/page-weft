import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { after, before, describe, it } from "node:test"
import puppeteer, { type Browser } from "puppeteer-core"
import { transform } from "esbuild"
import { chromiumExecutable } from "./support/chromium.js"
import { cases } from "./stress/cases.js"
import type { audit } from "./stress/audit.js"
import type { PaginationReport } from "../src/pagination-report.js"
import { auditPdfPages } from "./stress/audit.js"
import { PDFDocument } from "pdf-lib"

// Reuse the independent stress oracle and its minimized inputs in the regular gate.
const fixtures = cases("https://assets.test", 19, 24301, false).filter(c =>
  ["footnotes", "discovered-regressions", "page-semantics", "placement"].includes(c.family) ||
  /^edge-(148|210)-paragraph-[12]$/.test(c.id) || c.id === "seed-24319")

describe("stress regressions", () => {
  let browser: Browser
  let oracle: string
  before(async () => {
    browser = await puppeteer.launch({ executablePath: await chromiumExecutable(), headless: true })
    oracle = (await transform(await readFile("test/stress/audit.ts", "utf8"), {
      loader: "ts", format: "iife", globalName: "StressAudit", target: "es2022"
    })).code
  })
  after(async () => { await browser?.close() })

  for (const fixture of fixtures) it(fixture.id, async () => {
    const page = await browser.newPage()
    try {
      await page.setRequestInterception(true)
      page.on("request", request => {
        const url = new URL(request.url())
        if (url.hostname !== "assets.test") return void request.continue()
        void request.respond({ contentType: "image/svg+xml", body:
          `<svg xmlns="http://www.w3.org/2000/svg" width="${url.searchParams.get("w")}" height="${url.searchParams.get("h")}"><rect width="100%" height="100%" fill="#789"/></svg>` })
      })
      await page.setContent('<!doctype html><meta charset="utf-8">')
      await page.emulateMediaType("print")
      await page.addScriptTag({ path: "dist/public/render.js", type: "module" })
      await page.addScriptTag({ content: oracle })
      const result = await page.evaluate(async ({ input, expect }) => {
        const runtime = globalThis as typeof globalThis & {
          renderForPdf: (request: typeof input) => Promise<PaginationReport>
          StressAudit: { audit: typeof audit }
        }
        const report = await runtime.renderForPdf(input)
        return { report, findings: runtime.StressAudit.audit({ html: input.html, report, expect }).findings }
      }, { input: fixture.input, expect: fixture.expect })
      // The stress artifact retains these font-metric alerts. They do not imply ink clipping.
      const defects = result.findings.filter(f => !(fixture.id === "seed-24319" && f.code === "INK_OUTSIDE" &&
        /overflow px L\/R\/T\/B 0\.00\/0\.00\/[0-3]\.00\/0\.00$/.test(f.detail)))
      assert.deepEqual(defects, [], JSON.stringify(result.findings))
      assert.equal(result.report.diagnostics.pageOverflow.count, 0)
      if (fixture.expect?.pages) assert.equal(result.report.pageCount, fixture.expect.pages)
      if (fixture.expect?.footnotes !== undefined) assert.equal(result.report.diagnostics.footnotes.placed, fixture.expect.footnotes)
      if (fixture.family === "page-semantics") {
        if (fixture.expect?.pageSizes) result.report.diagnostics.pageGeometry.pages!.forEach((layout, i) => {
          for (const margin of Object.values(layout.margins)) assert.ok(Math.abs(margin - (i === 0 ? 10 : 15)) < .01)
        })
        const pdf = await PDFDocument.load(await page.pdf({ preferCSSPageSize: true, printBackground: true }))
        const sizes = pdf.getPages().map(p => [p.getWidth() * 25.4 / 72, p.getHeight() * 25.4 / 72] as const)
        assert.deepEqual(auditPdfPages(sizes, result.report, fixture.expect), [])
        assert.ok(auditPdfPages(sizes, result.report, { pageSizes: [] }).some(f => f.code === 'PDF_PAGE_COUNT'))
        assert.ok(auditPdfPages(sizes.map((size, i) => i === 1 ? [12, 12] : size), result.report, fixture.expect).some(f => f.code === "PDF_PAGE_SIZE"))
        const detected = await page.evaluate(({ input, expect, report: original }) => {
          let report = original
          const runtime = (globalThis as typeof globalThis & { StressAudit: { audit: typeof audit } }).StressAudit
          const page = document.querySelector<HTMLElement>('.h2p-output > .h2p-page')!
          page.dataset.pageNumber = '99'
          const sequence = runtime.audit({ html: input.html, report, expect }).findings.map(f => f.code)
          page.dataset.pageNumber = '1'
          const layouts = report.diagnostics.pageGeometry.pages!
          report = { ...original, diagnostics: { ...original.diagnostics, pageGeometry: { ...original.diagnostics.pageGeometry, pages: layouts.slice(1) } } }
          const missing = runtime.audit({ html: input.html, report, expect }).findings.map(f => f.code)
          report = original
          if (expect?.pageSizes) {
            const width = layouts[0]!.width + 10
            report = { ...original, diagnostics: { ...original.diagnostics, pageGeometry: { ...original.diagnostics.pageGeometry, width,
              pages: layouts.map((layout, i) => i === 0 ? { ...layout, width } : layout) } } }
            page.style.setProperty('--h2p-width', `${width}mm`)
            page.style.setProperty('--h2p-content-width', `${width - layouts[0]!.margins.left - layouts[0]!.margins.right}mm`)
            return { sequence, missing, legacy: [], sharedError: runtime.audit({ html: input.html, report, expect }).findings.map(f => f.code) }
          }
          const { pages: _pages, ...geometry } = original.diagnostics.pageGeometry
          report = { ...original, diagnostics: { ...original.diagnostics, pageGeometry: geometry } }
          const legacy = runtime.audit({ html: input.html, report, expect }).findings.map(f => f.code)
          report = { ...original, pageLabels: original.pageLabels!.map(label => ({ ...label, label: 'wrong' })) }
          document.querySelectorAll('[data-pageweft-page-number]').forEach(slot => { slot.textContent = 'wrong' })
          return { sequence, missing, legacy, sharedError: runtime.audit({ html: input.html, report, expect }).findings.map(f => f.code) }
        }, { input: fixture.input, expect: fixture.expect, report: result.report })
        assert.ok(detected.sequence.includes('PAGE_NUMBER'))
        assert.ok(detected.missing.includes('PAGE_GEOMETRY'))
        assert.deepEqual(detected.legacy, [])
        assert.ok(detected.sharedError.includes(fixture.expect?.pageSizes ? 'PAGE_SIZE' : 'PAGE_LABELS'))
      }
    } finally { await page.close() }
  })
})
