import assert from "node:assert/strict"

const response = await fetch("http://127.0.0.1:4173/api/render", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    html: "<main><h1>Custom page</h1><p>CSS @page controls both layout and PDF media.</p></main>",
    css: "@supports (display: grid) { @page { size: A5 landscape; margin: 10mm 12mm 14mm 16mm; } } body { font: 16px sans-serif; }",
    format: "A4",
    landscape: false,
    printBackground: true,
    marginMm: 20,
    oversizeMode: "scale"
  })
})

if (!response.ok) throw new Error(await response.text())
const bytes = new Uint8Array(await response.arrayBuffer())
const encoded = response.headers.get("x-html2pdf-report")
const report = encoded ? JSON.parse(decodeURIComponent(encoded)) : {}
const { pageGeometry } = report.diagnostics

assert.ok(Math.abs(pageGeometry.width - 210) < 0.1)
assert.ok(Math.abs(pageGeometry.height - 148) < 0.1)
assert.ok(Math.abs(pageGeometry.margins.top - 10) < 0.1)
assert.ok(Math.abs(pageGeometry.margins.right - 12) < 0.1)
assert.ok(Math.abs(pageGeometry.margins.bottom - 14) < 0.1)
assert.ok(Math.abs(pageGeometry.margins.left - 16) < 0.1)

const pdfText = new TextDecoder("latin1").decode(bytes)
const mediaBox = /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(pdfText)
assert.ok(mediaBox, "PDF MediaBox was not found")
assert.ok(Math.abs(Number(mediaBox[1]) - 595.28) < 1)
assert.ok(Math.abs(Number(mediaBox[2]) - 419.53) < 1)

console.log(JSON.stringify({ pageCount: report.pageCount, pageGeometry, mediaBox: mediaBox.slice(1) }, null, 2))
