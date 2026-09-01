import assert from "node:assert/strict"

const baseUrl = process.env.HTML2PDF_URL ?? "http://127.0.0.1:4173"
const validSvg = "data:image/svg+xml," + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>'
)
const response = await fetch(`${baseUrl}/api/render`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    html: `<img src="${validSvg}" alt="valid"><img src="https://invalid.example/image.png" alt="broken">`,
    css: "img { display:block; width:20mm; height:20mm; }",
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
const failures = report.diagnostics.decisions.filter(({ code }) => code === "RESOURCE_IMAGE_FAILED")
assert.equal(failures.length, 1)
assert.equal(failures[0].decision, "use-browser-broken-image-fallback")
assert.ok(report.warnings.some((warning) => warning.includes("图片资源加载失败")))
console.log(JSON.stringify({ warnings: report.warnings, failures }, null, 2))
