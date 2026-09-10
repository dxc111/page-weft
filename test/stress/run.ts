import assert from "node:assert/strict"
import { createServer } from "node:http"
import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import { access, appendFile, mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import puppeteer, { type Page } from "puppeteer-core"
import { PDFDocument } from "pdf-lib"
import { transform } from "esbuild"
import { chromiumExecutable } from "../support/chromium.js"
import { cases, type StressCase } from "./cases.js"
import type { audit, Finding } from "./audit.js"
import type { PaginationReport } from "../../src/pagination-report.js"

const seed = Number(process.env.STRESS_SEED ?? 24301), count = Number(process.env.STRESS_RANDOM ?? 1000)
const timeout = Number(process.env.STRESS_TIMEOUT_MS ?? 20000)
assert.ok(Number.isSafeInteger(seed) && seed >= 0 && Number.isSafeInteger(count) && count >= 0 && count <= 10000)
assert.ok(Number.isSafeInteger(timeout) && timeout > 0 && timeout <= 120000)
const directory = path.resolve(process.env.STRESS_OUTPUT ?? `artifacts/stress/${new Date().toISOString().replaceAll(":", "-")}`)
await mkdir(directory, { recursive: true })
const fontPath = process.env.STRESS_FONT ?? "/System/Library/Fonts/Supplemental/Arial.ttf"
const hasFont = await access(fontPath).then(() => true, () => false)
const server = createServer(async (request, response) => {
  const url = new URL(request.url!, "http://localhost")
  response.setHeader("Cache-Control", "no-store")
  await new Promise(resolve => setTimeout(resolve, Math.min(200, Number(url.searchParams.get("delay")) || 0)))
  if (url.pathname === "/image.svg") {
    const w = Number(url.searchParams.get("w")), h = Number(url.searchParams.get("h"))
    response.setHeader("Content-Type", "image/svg+xml")
    response.end(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#dbeafe"/><path d="M0 0L${w} ${h}M${w} 0L0 ${h}" stroke="#2563eb" stroke-width="3"/><rect x="1" y="1" width="${w - 2}" height="${h - 2}" fill="none" stroke="#102345" stroke-width="2"/></svg>`)
  } else if (url.pathname === "/font.ttf" && hasFont) {
    response.setHeader("Content-Type", "font/ttf"); response.end(await readFile(fontPath))
  } else if (url.pathname === "/") response.end('<!doctype html><meta charset="utf-8"><title>Isolated Pageweft stress test</title>')
  else { response.statusCode = 404; response.end("missing test resource") }
})
await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
const address = server.address(); assert.ok(address && typeof address !== "string")
const origin = `http://127.0.0.1:${address.port}`
const browser = await puppeteer.launch({ executablePath: await chromiumExecutable(), headless: true })
const oracle = await transform(await readFile("test/stress/audit.ts", "utf8"), { loader: "ts", format: "iife", globalName: "StressAudit", target: "es2022" })
const open = async () => {
  const page = await browser.newPage()
  await page.goto(origin); await page.emulateMediaType("print")
  await page.addScriptTag({ path: path.resolve("dist/public/render.js"), type: "module" })
  await page.addScriptTag({ content: oracle.code })
  return page
}
let page = await open()
type RunResult = { id: string; family: string; status: string; ms: number; pages?: number; findings: Finding[]; report?: PaginationReport; pdf?: string }
const results: RunResult[] = [], saved = new Set<string>()
const metadata = { seed, randomCases: count, timeout, browser: await browser.version(), node: process.version,
  commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  runtimeSha256: createHash("sha256").update(await readFile("dist/public/render.js")).digest("hex"), fontTest: hasFont }
async function deadline<T>(promise: Promise<T>, ms = timeout): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try { return await Promise.race([promise, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("STRESS_WATCHDOG")), ms) })]) }
  finally { clearTimeout(timer) }
}
const render = (p: Page, c: StressCase) => p.evaluate(async input => {
  try { return { report: await (globalThis as typeof globalThis & { renderForPdf: (r: typeof input) => Promise<PaginationReport> }).renderForPdf(input) } }
  catch (error) { return { error: { code: (error as { code?: string }).code ?? "RENDER_ERROR", message: String(error) } } }
}, c.input)
const inspect = (p: Page, html: string, report: PaginationReport) => p.evaluate(input =>
  (globalThis as typeof globalThis & { StressAudit: { audit: typeof audit } }).StressAudit.audit(input), { html, report })
async function run(c: StressCase) {
  const start = performance.now(), findings: Finding[] = []
  let report: PaginationReport | undefined
  try {
    const rendered = await deadline(render(page, c))
    if (rendered.error) {
      if (!c.expect?.error || rendered.error.code !== c.expect.error) findings.push({ code: rendered.error.code, detail: rendered.error.message })
    } else {
      report = rendered.report!
      if (c.expect?.error) findings.push({ code: "EXPECTED_ERROR", detail: c.expect.error })
      const inspected = await deadline(inspect(page, c.input.html, report))
      findings.push(...inspected.findings.filter(f => !(c.expect?.overflow && ["INK_OUTSIDE", "BOX_OVERFLOW"].includes(f.code)) && !(c.expect?.empty && f.code === "EMPTY_PAGE")))
      if (c.expect?.pages !== undefined && report.pageCount !== c.expect.pages) findings.push({ code: "PAGE_COUNT", detail: `${report.pageCount} != ${c.expect.pages}` })
      if (c.expect?.footnotes !== undefined && report.diagnostics.footnotes.placed !== c.expect.footnotes) findings.push({ code: "FOOTNOTE_COUNT", detail: JSON.stringify(report.diagnostics.footnotes) })
      if (c.expect?.overflow && !report.diagnostics.decisions.some(d => d.code === "OVERSIZE_OVERFLOW")) findings.push({ code: "OVERFLOW_UNREPORTED", detail: "Missing oversize decision" })
    }
  } catch (error) {
    findings.push({ code: String(error).includes("STRESS_WATCHDOG") ? "WATCHDOG" : "HARNESS_ERROR", detail: String(error) })
    await page.close().catch(() => {}); page = await open()
  }
  const result: RunResult = { id: c.id, family: c.family, status: findings.length ? c.probe ? "probe-fail" : "fail" : "pass", ms: Math.round(performance.now() - start), findings,
    ...(report ? { pages: report.pageCount, report } : {}) }
  const evidence = c.sample || (findings.length && !saved.has(c.family))
  if (evidence && report && report.pageCount <= 150) {
    if (findings.length) saved.add(c.family)
    await writeFile(path.join(directory, `${c.id}.rendered.html`), await page.content())
    const element = await page.$(`.h2p-page[data-page-number="${findings.find(f => f.page)?.page ?? 1}"]`)
    await element?.screenshot({ path: path.join(directory, `${c.id}.png`) }).catch(() => {})
    if (process.env.STRESS_PDF !== "0") {
      try {
        const bytes = await page.pdf({ preferCSSPageSize: true, printBackground: true, timeout: 20000 })
        result.pdf = `${c.id}.pdf`; await writeFile(path.join(directory, result.pdf), bytes)
        const pdf = await PDFDocument.load(bytes)
        if (pdf.getPageCount() !== report.pageCount) findings.push({ code: "PDF_PAGE_COUNT", detail: `${pdf.getPageCount()} != ${report.pageCount}` })
        const geometry = report.diagnostics.pageGeometry
        if (pdf.getPages().some(p => Math.abs(p.getWidth() * 25.4 / 72 - geometry.width) > .3 || Math.abs(p.getHeight() * 25.4 / 72 - geometry.height) > .3)) findings.push({ code: "PDF_PAGE_SIZE", detail: "MediaBox differs from requested dimensions" })
      } catch (error) { findings.push({ code: "PDF_ERROR", detail: String(error) }) }
    }
    result.status = findings.length ? c.probe ? "probe-fail" : "fail" : "pass"
  }
  if (findings.length) await writeFile(path.join(directory, `${c.id}.input.json`), JSON.stringify(c, null, 2))
  results.push(result)
  await appendFile(path.join(directory, "progress.jsonl"), JSON.stringify(result) + "\n")
  if (findings.length && evidence) console.log(`FAIL ${c.id}: ${[...new Set(findings.map(f => f.code))].join(", ")}`)
  if (results.length % 25 === 0) console.log(`PROGRESS ${results.length}: ${results.filter(r => r.status === "pass").length} passed, ${results.filter(r => r.status === "fail").length} failed`)
}
try {
  // Prove the independent oracle can detect corruption before trusting a green run.
  const control = cases(origin, 0, seed, false).find(c => c.id === "text-unicode-100")!
  const rendered = await render(page, control); assert.ok(rendered.report)
  assert.deepEqual((await inspect(page, control.input.html, rendered.report)).findings, [], "oracle rejected clean control")
  await page.evaluate(() => { const n = document.querySelector<HTMLElement>("[data-stress-text]")!; n.textContent = "LOST"; n.after(n.cloneNode(true)); n.style.position = "relative"; n.style.left = "2000px" })
  const broken = await inspect(page, control.input.html, rendered.report)
  for (const code of ["TEXT_CHANGED", "ID_DUPLICATED", "INK_OUTSIDE"]) assert.ok(broken.findings.some(f => f.code === code), `oracle missed ${code}`)
  console.log("ORACLE SELF-CHECK passed: text loss, duplicate IDs and visual overflow detected")
  const selected = cases(origin, count, seed, hasFont).filter(c => !process.env.STRESS_FILTER || [c.id, c.family].includes(process.env.STRESS_FILTER))
  assert.ok(selected.length, "No matching stress cases")
  console.log(`RUN ${selected.length} cases; artifacts: ${directory}`)
  for (const c of selected) await run(c)
} finally {
  await browser.close(); await new Promise<void>(resolve => server.close(() => resolve()))
  const families = [...new Set(results.map(r => r.family))].map(family => {
    const rows = results.filter(r => r.family === family)
    return { family, total: rows.length, passed: rows.filter(r => r.status === "pass").length, failed: rows.filter(r => r.status === "fail").length, probes: rows.filter(r => r.status === "probe-fail").length }
  })
  await writeFile(path.join(directory, "results.json"), JSON.stringify({ metadata, families, results }, null, 2))
  const failures = results.filter(r => r.status !== "pass")
  const markdown = `# Pageweft stress results\n\nSeed: ${seed}. Chromium: ${metadata.browser}. Runtime: ${metadata.runtimeSha256}.\n\n` +
    `| Family | Cases | Passed | Failed | Probe failures |\n|---|---:|---:|---:|---:|\n${families.map(f => `| ${f.family} | ${f.total} | ${f.passed} | ${f.failed} | ${f.probes} |`).join("\n")}\n\n` +
    `Reproduce one case: \`STRESS_FILTER=case-id STRESS_SEED=${seed} pnpm test:stress\`. Full details: [results.json](results.json).\n\n` +
    failures.slice(0, 60).map(r => `- [${r.id}](${r.id}.input.json): ${[...new Set(r.findings.map(f => f.code))].join(", ")}`).join("\n") + "\n"
  await writeFile(path.join(directory, "report.md"), markdown)
  console.log(JSON.stringify({ directory, families, total: results.length, failed: failures.length }))
  if (results.some(r => r.status === "fail")) process.exitCode = 1
}
