import assert from "node:assert/strict"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { render } from "./render.mjs"

const svgImage = ({ label, width, height, start, end }) => "data:image/svg+xml," + encodeURIComponent(`
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${label}">
    <defs><linearGradient id="g"><stop stop-color="${start}"/><stop offset="1" stop-color="${end}"/></linearGradient></defs>
    <rect width="100%" height="100%" rx="18" fill="url(#g)"/>
    <circle cx="${Math.round(width * .2)}" cy="${Math.round(height * .35)}" r="${Math.round(height * .18)}" fill="#fff" opacity=".82"/>
    <path d="M0 ${Math.round(height * .8)} L${Math.round(width * .35)} ${Math.round(height * .48)} L${Math.round(width * .58)} ${Math.round(height * .7)} L${width} ${Math.round(height * .25)} V${height} H0Z" fill="#13233f" opacity=".72"/>
    <text x="${Math.round(width * .05)}" y="${Math.round(height * .92)}" fill="#fff" font-family="sans-serif" font-size="${Math.max(16, Math.min(Math.round(height * .1), Math.round(width / label.length)))}">${label}</text>
  </svg>`)

const bmpImage = (width, height) => {
  const rowSize = (width * 3 + 3) & ~3
  const pixelBytes = rowSize * height
  const bytes = Buffer.alloc(54 + pixelBytes)
  bytes.write("BM", 0)
  bytes.writeUInt32LE(bytes.length, 2)
  bytes.writeUInt32LE(54, 10)
  bytes.writeUInt32LE(40, 14)
  bytes.writeInt32LE(width, 18)
  bytes.writeInt32LE(height, 22)
  bytes.writeUInt16LE(1, 26)
  bytes.writeUInt16LE(24, 28)
  bytes.writeUInt32LE(pixelBytes, 34)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = 54 + (height - y - 1) * rowSize + x * 3
      bytes[offset] = 72 + Math.round(120 * y / height)
      bytes[offset + 1] = 90 + Math.round(130 * x / width)
      bytes[offset + 2] = (Math.floor(x / 18) + Math.floor(y / 18)) % 2 === 0 ? 245 : 255
    }
  }
  return `data:image/bmp;base64,${bytes.toString("base64")}`
}

const hero = svgImage({ label: "HERO-IMAGE", width: 900, height: 480, start: "#2f6fed", end: "#61d4b3" })
const thumbnail = bmpImage(180, 120)
const portrait = svgImage({ label: "TALL-IMAGE", width: 320, height: 1100, start: "#7c5cff", end: "#ef6fa8" })
const prose = (prefix, count) => Array.from(
  { length: count },
  (_, index) => `${prefix}${index + 1}：图文混排应保持阅读顺序、图片比例与合法分页边界。`
).join("")
const rows = Array.from({ length: 34 }, (_, index) => `
  <tr>
    <td>${index + 1}</td>
    <td>${index % 7 === 0 ? `<img class="thumb" src="${thumbnail}" alt="表格缩略图 ${index + 1}">` : "文字记录"}</td>
    <td>${prose("表格行", 2)}</td>
  </tr>`).join("")

const request = {
  html: `<article>
    <header><p class="eyebrow">COMPLEX PAGINATION FIXTURE</p><h1>复杂图文混排验收</h1></header>
    <section class="lead"><h2>图前正文</h2><p>${prose("引言", 13)}</p></section>
    <figure class="hero"><img src="${hero}" alt="蓝绿色山景测试图"><figcaption>图 1 · 横幅图片与图注必须作为整体移页。</figcaption></figure>
    <section><h2>图片后的双栏信息</h2><div class="cards"><p>${prose("卡片甲", 5)}</p><p>${prose("卡片乙", 5)}</p></div></section>
    <table><thead><tr><th>#</th><th>缩略图</th><th>说明</th></tr></thead><tbody>${rows}</tbody></table>
    <section><h2>嵌套列表、图片与脚注</h2><ol start="3">
      <li>${prose("外层条目", 8)}<ol><li>${prose("内层条目", 10)}<span class="footnote">图片后的列表脚注必须留在引用所在页的脚注区。</span></li></ol></li>
      <li><figure class="inline-figure"><img src="${thumbnail}" alt="列表内缩略图"><figcaption>图 2 · 列表内图片。</figcaption></figure>${prose("后续条目", 9)}</li>
    </ol></section>
    <section><h2>超高图片缩放</h2><p>下一张替换元素高于单页，应整体等比缩放并产生明确诊断。<span class="footnote">缩放图片附近的第二条脚注。</span></p>
      <img class="portrait" src="${portrait}" alt="需要缩放的纵向测试图">
    </section>
  </article>`,
  css: `@page { size: A5; margin: 12mm; @footnote { max-height: 32%; border-top: .3mm solid #2f6fed; } }
    body { color: #172033; font: 11px/1.5 system-ui, sans-serif; }
    h1 { margin: 0 0 5mm; font-size: 25px; } h2 { margin: 5mm 0 2mm; font-size: 17px; }
    p { margin: 0 0 3mm; } .eyebrow { color: #2f6fed; font-size: 9px; letter-spacing: .12em; }
    .lead { min-height: 67mm; } figure { margin: 4mm 0; break-inside: avoid; }
    figure img { display: block; width: 100%; height: auto; } figcaption { margin-top: 1.5mm; color: #536078; font-size: 9px; }
    .hero { padding: 3mm; border: .3mm solid #aac5ff; background: #f2f6ff; }
    .cards { display: grid; grid-template-columns: 1fr 1fr; gap: 3mm; break-inside: avoid; }
    .cards p { padding: 3mm; border-radius: 2mm; background: #eef7f4; }
    table { width: 100%; border-collapse: collapse; margin: 4mm 0; font-size: 9px; }
    th, td { padding: 1.4mm; border: .2mm solid #aeb8c8; text-align: left; vertical-align: middle; }
    thead { color: white; background: #172033; } .thumb { display: block; width: 14mm; height: 9mm; object-fit: cover; }
    ol { padding-inline-start: 7mm; } li { margin-bottom: 2mm; }
    .inline-figure { float: right; width: 29mm; margin: 0 0 2mm 3mm; }
    .footnote { float: footnote; footnote-policy: line; }
    .portrait { display: block; width: 72mm; height: 260mm; object-fit: cover; break-inside: avoid; }`,
  format: "A4",
  landscape: false,
  printBackground: true,
  marginMm: 12,
  oversizeMode: "scale"
}

const { report, bytes } = await render(request)
assert.equal(new TextDecoder().decode(bytes.slice(0, 4)), "%PDF")
assert.ok(report.pageCount >= 6, `expected at least 6 pages, got ${report.pageCount}`)
assert.equal(report.diagnostics.pageOverflow.count, 0, "mixed fixture must not overflow")
assert.equal(report.diagnostics.footnotes.defined, 2)
assert.equal(report.diagnostics.footnotes.placed, 2)
assert.equal(
  report.diagnostics.decisions.filter(({ code }) => code === "RESOURCE_IMAGE_FAILED").length,
  0,
  "all embedded images must decode"
)
assert.ok(
  report.diagnostics.decisions.some(({ code }) => code === "OVERSIZE_SCALED"),
  "the tall image must take the scale path"
)

const outputDirectory = path.resolve("output/pdf")
await mkdir(outputDirectory, { recursive: true })
const outputPath = path.join(outputDirectory, "mixed-content-smoke.pdf")
await writeFile(outputPath, bytes)
console.log(JSON.stringify({ outputPath, bytes: bytes.length, ...report }, null, 2))
