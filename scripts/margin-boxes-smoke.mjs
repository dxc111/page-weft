import assert from "node:assert/strict"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"

const baseUrl = process.env.HTML2PDF_URL ?? "http://127.0.0.1:4173"
const response = await fetch(`${baseUrl}/api/render`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    html: Array.from({ length: 3 }, (_, index) =>
      `<section><h1>Chapter ${index + 1}</h1><p>Native margin box verification.</p></section>`
    ).join(""),
    css: `@page {
      size: A5;
      margin: 18mm 14mm 20mm;
      @top-center { content: "INDEPENDENT ENGINE"; color: #345; font: 9pt sans-serif; }
      @bottom-center { content: "PAGE " counter(page) " / " counter(pages); font: 9pt sans-serif; }
    }
    body { font: 14pt/1.5 sans-serif; color: #172033; }
    section { height: 80mm; break-after: page; }
    section:last-child { break-after: auto; }`,
    format: "A4",
    landscape: false,
    printBackground: true,
    marginMm: 12,
    oversizeMode: "scale"
  })
})

if (!response.ok) throw new Error(await response.text())
const encoded = response.headers.get("x-html2pdf-report")
assert.ok(encoded, "missing pagination report")
const report = JSON.parse(decodeURIComponent(encoded))
assert.equal(report.pageCount, 3)

const outputDirectory = path.resolve("output/pdf")
await mkdir(outputDirectory, { recursive: true })
const outputPath = path.join(outputDirectory, "margin-boxes-smoke.pdf")
await writeFile(outputPath, new Uint8Array(await response.arrayBuffer()))
console.log(JSON.stringify({ outputPath, pageCount: report.pageCount }, null, 2))
