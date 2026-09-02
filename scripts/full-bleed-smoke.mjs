import assert from "node:assert/strict"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { render } from "./render.mjs"

const body = (chapter) => `<section class="chapter">
  <p class="eyebrow">CHAPTER ${chapter}</p>
  <h2>${chapter === 1 ? "正文保留独立页边距" : "页眉页脚持续生效"}</h2>
  ${Array.from({ length: 8 }, (_, index) =>
    `<p>第 ${chapter}-${index + 1} 段用于检查正文、页边距、分页顺序和 PDF 文本完整性。</p>`
  ).join("")}
</section>`

const { bytes, report } = await render({
  html: `<section class="cover">
      <p class="cover-label">HTML2PDF STUDIO / FULL BLEED</p>
      <h1>首页全出血验收</h1>
      <p>蓝色背景覆盖完整 A4 MediaBox，正文从下一页恢复页边距。</p>
    </section>${body(1)}${body(2)}`,
  css: `@page {
      size: A4;
      margin: 18mm 16mm 20mm;
      @top-center { content: "HTML2PDF STUDIO / RUNNING HEADER"; color: #345; font: 9pt sans-serif; }
      @bottom-center { content: "PAGE " counter(page) " / " counter(pages); font: 9pt sans-serif; }
    }
    @page:first {
      margin: 0;
      @top-center { content: none; }
      @bottom-center { content: none; }
    }
    html, body { margin: 0; }
    body { color: #172033; font: 14px/1.55 sans-serif; }
    .cover {
      width: 210mm; height: 297mm; box-sizing: border-box; padding: 24mm;
      color: white; background: linear-gradient(145deg, #122b4d, #17618c);
      break-after: page;
    }
    .cover-label, .eyebrow { font: 700 9px/1.3 monospace; letter-spacing: .18em; }
    .cover h1 { margin: 58mm 0 8mm; font-size: 38px; }
    .cover p { max-width: 120mm; font-size: 17px; }
    .chapter { min-height: 130mm; break-after: page; }
    .chapter:last-child { break-after: auto; }
    .chapter h2 { margin: 6mm 0; font-size: 28px; }
    .chapter p { margin: 0 0 4mm; }
    .eyebrow { color: #17618c; }`,
  format: "A4",
  landscape: false,
  printBackground: true,
  marginMm: 14,
  oversizeMode: "overflow"
})

assert.equal(report.pageCount, 3)
assert.equal(report.diagnostics.pageOverflow.count, 0)
assert.deepEqual(Object.values(report.diagnostics.pageGeometry.margins).map(Math.round), [18, 16, 20, 16])
assert.deepEqual(Object.values(report.diagnostics.pageGeometry.firstPageMargins).map(Math.round), [0, 0, 0, 0])
const outputDirectory = path.resolve("output/pdf")
await mkdir(outputDirectory, { recursive: true })
const outputPath = path.join(outputDirectory, "full-bleed-header-footer.pdf")
await writeFile(outputPath, bytes)
console.log(JSON.stringify({ outputPath, pageCount: report.pageCount, pageGeometry: report.diagnostics.pageGeometry }, null, 2))
