import assert from "node:assert/strict"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"

const baseUrl = process.env.HTML2PDF_URL ?? "http://127.0.0.1:4173"
const rows = Array.from({ length: 64 }, (_, index) => {
  const number = index + 1
  return `<tr><td>${number}</td><td>跨页表格第 ${number} 行，用于验证列宽与边框。</td><td>${number % 3 === 0 ? "复核" : "通过"}</td></tr>`
}).join("")
const longText = Array.from(
  { length: 95 },
  (_, index) => `第 ${index + 1} 段行内文本用于验证二分切片、中文断点与跨页后的段落边距。`
).join(" ")

const request = {
  html: `<article>
    <h1>自研分页压力样稿</h1>
    <p>此样稿同时验证打印媒体、transform 视觉尺寸和表格跨页。</p>
    <section class="transformed"><b>已缩放元素</b><p>布局高度为 150mm，视觉高度约为 75mm，不应被误判为超高元素。</p></section>
    <table><thead><tr><th>#</th><th>内容</th><th>状态</th></tr></thead><tbody>
      <tr><td rowspan="2">R</td><td>rowspan 行组第一行</td><td>保持</td></tr>
      <tr><td>rowspan 行组第二行</td><td>同页</td></tr>${rows}
    </tbody></table>
    <section><h2>长文本切片</h2><p class="long-text">${longText}</p></section>
    <section class="media-oversize"><svg viewBox="0 0 20 20" aria-label="print marker"><circle cx="10" cy="10" r="8" /></svg></section>
  </article>`,
  css: `body { font: 13px/1.45 system-ui, sans-serif; color: #172033; }
    h1 { font-size: 28px; }
    .transformed { height: 150mm; padding: 10mm; background: #eef4ff; transform: scale(.5); transform-origin: top left; }
    table { width: 100%; border-collapse: collapse; }
    th, td { padding: 3mm; border: 1px solid #8c97a8; text-align: left; }
    thead { color: white; background: #172033; }
    .media-oversize { height: 20mm; background: #fff0eb; }
    .media-oversize svg { width: 20mm; fill: #df4f2c; }
    @media print { .media-oversize { height: 350mm; } }
    @media screen { .media-oversize { height: 20mm; } }`,
  format: "A4",
  landscape: false,
  printBackground: true,
  marginMm: 12,
  oversizeMode: "scale"
}

const response = await fetch(`${baseUrl}/api/render`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(request)
})
if (!response.ok) throw new Error(await response.text())

const encodedReport = response.headers.get("x-html2pdf-report")
assert.ok(encodedReport, "missing pagination report")
const report = JSON.parse(decodeURIComponent(encodedReport))
const bytes = new Uint8Array(await response.arrayBuffer())
console.log("pagination report", report)
assert.equal(new TextDecoder().decode(bytes.slice(0, 4)), "%PDF")
assert.ok(report.pageCount >= 6, `expected at least 6 pages, got ${report.pageCount}`)
assert.ok(report.warnings.some((warning) => warning.includes("超出单页")), "print media oversize was not detected")

const outputDirectory = path.resolve("output/pdf")
await mkdir(outputDirectory, { recursive: true })
const outputPath = path.join(outputDirectory, "pagination-stress.pdf")
await writeFile(outputPath, bytes)
console.log(JSON.stringify({ outputPath, bytes: bytes.length, ...report }, null, 2))
