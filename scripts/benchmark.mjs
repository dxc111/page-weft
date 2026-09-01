import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"

const endpoint = process.env.HTML2PDF_ENDPOINT ?? "http://127.0.0.1:4173/api/render"
const runs = Math.max(1, Number.parseInt(process.env.BENCHMARK_RUNS ?? "10", 10) || 10)
const pageCounts = (process.env.BENCHMARK_PAGES ?? "10,100,500")
  .split(",")
  .map((value) => Number.parseInt(value, 10))
  .filter((value) => Number.isFinite(value) && value > 0)
const budgets = JSON.parse(await readFile(new URL("../benchmarks/budgets.json", import.meta.url), "utf8"))

const escapeHtml = (value) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;")

const requestFor = (pages) => {
  const sections = Array.from({ length: pages }, (_, pageIndex) => {
    const rows = Array.from({ length: 5 }, (_, rowIndex) =>
      `<tr><td>${pageIndex + 1}.${rowIndex + 1}</td><td>${escapeHtml("中文 mixed text ".repeat(7))}</td></tr>`
    ).join("")
    return `<section class="benchmark-page">
      <h2>Page ${pageIndex + 1}</h2>
      <p>${escapeHtml("HTML pagination benchmark 中英文内容 ".repeat(18))}</p>
      <table><thead><tr><th>#</th><th>Content</th></tr></thead><tbody>${rows}</tbody></table>
      <div class="scaled">transform scale</div>
    </section>`
  }).join("")

  return {
    html: `<main>${sections}</main>`,
    css: `body{font:14px/1.45 system-ui,sans-serif;color:#172033}
      .benchmark-page{break-after:page}
      .benchmark-page:last-child{break-after:auto}
      h2{margin:0 0 8px}p{margin:0 0 10px}
      table{width:100%;border-collapse:collapse}th,td{border:1px solid #bbb;padding:3px 5px}
      .scaled{margin-top:8px;width:110%;transform:scale(.9);transform-origin:top left}`,
    format: "A4",
    landscape: false,
    printBackground: true,
    marginMm: 14,
    oversizeMode: "scale"
  }
}

const percentile = (values, fraction) => {
  const sorted = [...values].sort((left, right) => left - right)
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)]
}

const render = async (pages) => {
  const startedAt = performance.now()
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(requestFor(pages))
  })
  const wallMs = performance.now() - startedAt
  if (!response.ok) throw new Error(await response.text())
  await response.arrayBuffer()
  const encoded = response.headers.get("x-html2pdf-report")
  const report = encoded ? JSON.parse(decodeURIComponent(encoded)) : {}
  assert.equal(report.pageCount, pages)
  return { wallMs, report }
}

const results = {}
const violations = []
const coldStart = await render(1)
for (const pages of pageCounts) {
  const samples = []
  for (let run = 0; run < runs; run += 1) samples.push(await render(pages))
  const wallP95Ms = percentile(samples.map(({ wallMs }) => wallMs), 0.95)
  const layoutP95Ms = percentile(samples.map(({ report }) => report.diagnostics.performance.layoutMs), 0.95)
  const maxBatchMs = Math.max(...samples.map(({ report }) => report.diagnostics.performance.maxBatchMs))
  const limit = budgets.limits[String(pages)]
  results[pages] = {
    runs,
    wallP95Ms: Number(wallP95Ms.toFixed(2)),
    layoutP95Ms,
    maxBatchMs: Number(maxBatchMs.toFixed(2)),
    lastDiagnostics: samples.at(-1).report.diagnostics
  }
  if (limit) {
    if (wallP95Ms > limit.wallP95Ms) violations.push(`${pages} pages wall P95 ${wallP95Ms}ms > ${limit.wallP95Ms}ms`)
    if (layoutP95Ms > limit.layoutP95Ms) violations.push(`${pages} pages layout P95 ${layoutP95Ms}ms > ${limit.layoutP95Ms}ms`)
    if (maxBatchMs > limit.maxBatchMs) violations.push(`${pages} pages batch ${maxBatchMs}ms > ${limit.maxBatchMs}ms`)
  }
}

console.log(JSON.stringify({
  profile: budgets.profile,
  coldStartWallMs: Number(coldStart.wallMs.toFixed(2)),
  results,
  violations
}, null, 2))
assert.deepEqual(violations, [], `performance budget failed:\n${violations.join("\n")}`)
