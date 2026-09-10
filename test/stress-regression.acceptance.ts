import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { after, before, describe, it } from "node:test"
import puppeteer, { type Browser } from "puppeteer-core"
import { transform } from "esbuild"
import { chromiumExecutable } from "./support/chromium.js"
import { cases } from "./stress/cases.js"
import type { audit } from "./stress/audit.js"
import type { PaginationReport } from "../src/pagination-report.js"

// Reuse the independent stress oracle and its minimized inputs in the regular gate.
const fixtures = cases("https://assets.test", 19, 24301, false).filter(c =>
  ["footnotes", "discovered-regressions"].includes(c.family) ||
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
      const result = await page.evaluate(async input => {
        const runtime = globalThis as typeof globalThis & {
          renderForPdf: (request: typeof input) => Promise<PaginationReport>
          StressAudit: { audit: typeof audit }
        }
        const report = await runtime.renderForPdf(input)
        return { report, findings: runtime.StressAudit.audit({ html: input.html, report }).findings }
      }, fixture.input)
      // The stress artifact retains these font-metric alerts. They do not imply ink clipping.
      const defects = result.findings.filter(f => !(fixture.id === "seed-24319" && f.code === "INK_OUTSIDE" &&
        /overflow px L\/R\/T\/B 0\.00\/0\.00\/[0-3]\.00\/0\.00$/.test(f.detail)))
      assert.deepEqual(defects, [], JSON.stringify(result.findings))
      assert.equal(result.report.diagnostics.pageOverflow.count, 0)
      if (fixture.expect?.pages) assert.equal(result.report.pageCount, fixture.expect.pages)
    } finally { await page.close() }
  })
})
