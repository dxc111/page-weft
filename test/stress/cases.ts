import type { RenderRequest } from "../../src/contract.js"

export type StressCase = {
  id: string; family: string; input: { -readonly [K in keyof RenderRequest]: RenderRequest[K] }; sample?: boolean; probe?: boolean
  expect?: { error?: string; overflow?: boolean; pages?: number; footnotes?: number; empty?: boolean
    pageBox?: "sheet" | "content"; pageSizes?: ReadonlyArray<readonly [number, number]>
    pageLabels?: readonly string[]; targets?: Readonly<Record<string, number>> }
}
const prose = "分页必须保留中文、English words、e\u0301、👩🏽‍💻及标点。长段落应当连续，图片应完整。"
const escape = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;")
const baseCss = `@page{size:A5;margin:18mm 24mm 22mm 20mm}body{font:16px/24px sans-serif}
  *{box-sizing:border-box}p{margin:0 0 6px;orphans:2;widows:2}h2{break-after:avoid;font-size:20px;line-height:26px}
  img{max-width:100%;height:auto}figure{margin:0;display:grid;break-inside:avoid}
  table{width:100%;border-collapse:collapse}td,th{border:1px solid #789;padding:4px;overflow-wrap:anywhere}
  [data-stress-box]{background:#edf2f7}ol,ul{padding-left:20px}.stress-inline-note{float:footnote}`
type Text = (value: string) => string
const make = (id: string, family: string, html: (text: Text) => string, css = "", extra: Partial<StressCase> = {}): StressCase => {
  let n = 0
  return { id, family, input: {
    html: html(s => `<span id="${id}-t${++n}" data-stress-text="${n}">${escape(s)}</span>`),
    css: baseCss + css, format: "A5", landscape: false, printBackground: true, marginMm: 14, oversizeMode: "scale",
    pageTemplate: { header: '<span style="font:8px/10px sans-serif">PAGEWEFT STRESS</span>', footer: '<span style="font:8px/10px sans-serif" data-pageweft-page></span>' }
  }, ...extra }
}
const rng = (seed: number) => () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 0x100000000 }

export function cases(assets: string, count: number, seed: number, hasFont: boolean): StressCase[] {
  const result: StressCase[] = []
  for (const pageBox of ["sheet", "content"] as const) {
    const c = make(`mixed-paper-${pageBox}`, "page-semantics", t => `<p>${t("A5")}</p><section style="page:wide"><p>${t("A4 landscape")}</p></section>`,
      "@page{size:A5;margin:10mm}@page wide{size:A4 landscape;margin:15mm}",
      { sample: true, expect: { pages: 2, pageBox, pageSizes: [[148, 210], [297, 210]] } })
    if (pageBox === "content") delete c.input.pageTemplate
    result.push(c)
  }
  const folios = make("logical-folios", "page-semantics", t =>
    `<section id="cover"><h1 id="title">${t("Cover")}</h1></section><nav id="contents"></nav>` +
    `<section id="body"><h1 id="chapter">${t("Chapter")}</h1></section><section id="appendix"><h1 id="extra">${t("Appendix")}</h1></section>`,
    "@page:first{margin:10mm}", { sample: true, expect: { pages: 4, pageLabels: ["", "i", "1", "A-1"], targets: { title: 1, chapter: 3, extra: 4 } } })
  folios.input.toc = { container: "#contents" }
  folios.input.sections = [{ from: "#cover", numbering: false }, { from: "#contents", numbering: { style: "lower-roman", start: 1 } },
    { from: "#body", numbering: { start: 1 } }, { from: "#appendix", numbering: { start: 1, prefix: "A-" } }]
  result.push(folios)
  result.push(make("placement-rollback", "placement", t => `<div data-stress-box style="height:120mm"></div><article id="shared">` +
    `<h2>${t("Keep this heading")}<a role="doc-noteref" href="#shared-note"></a></h2><p>${t(prose.repeat(3))}</p>` +
    `<table><tbody>${Array.from({ length: 5 }, (_, i) => `<tr><td>${t(prose.repeat(15))}${i === 0 ? '<a role="doc-noteref" href="#cell-note"></a>' : ''}</td><td>${t(`row ${i}`)}</td></tr>`).join("")}</tbody></table></article>` +
    `<aside id="shared-note" role="doc-footnote"><em>${t(prose.repeat(4))}</em></aside><aside id="cell-note" role="doc-footnote">${t("Cell note")}</aside>`,
    "aside{footnote-policy:block}", { expect: { footnotes: 2 }, sample: true }))
  const image = (id: string, width = 400, height = 192, delay = 0) =>
    `<img id="image-${id}" data-stress-image="${id}" alt="image ${id}" src="${assets}/image.svg?w=${width}&h=${height}&delay=${delay}&id=${id}">`
  for (const paper of [[148, 210], [210, 297]]) for (const delta of [-2, -1, -.75, -.25, 0, .25, .75, 1, 2]) {
    for (const kind of ["image", "paragraph", "avoid-paragraph"]) {
      const id = `edge-${paper[0]}-${kind}-${String(delta).replaceAll(".", "_")}`
      const item = make(id, "page-boundary", t => `<div data-stress-box style="height:${(paper[1]! - 40) * 96 / 25.4 - 96 + delta}px"></div>` +
        (kind === "image" ? `<figure style="width:200px">${image(id)}</figure>` : `<p>${Array.from({ length: 4 }, () => t("边界行 ABC")).join("<br>")}</p>`),
      `@page{size:${paper[0]}mm ${paper[1]}mm}p{margin:0;${kind === "avoid-paragraph" ? "break-inside:avoid" : ""}}`)
      if (Math.abs(delta) > .75) item.expect = { pages: delta > 0 ? 2 : 1 }
      item.sample = delta === 1 && kind === "image"
      result.push(item)
    }
  }
  for (const length of [1, 100, 1000, 10_000, 50_000]) for (const mode of ["unicode", "url", "pre"]) {
    result.push(make(`text-${mode}-${length}`, "long-text", t => mode === "pre"
      ? `<pre style="white-space:pre-wrap;overflow-wrap:anywhere">${t(("line 漢字\n").repeat(Math.ceil(length / 8)))}</pre>`
      : `<p><a href="#end"><em>${t((mode === "url" ? "https://example.test/" + "W".repeat(length) : prose.repeat(Math.ceil(length / prose.length))))}</em></a></p><h2 id="end">${t("结束")}</h2>`,
    "p{overflow-wrap:anywhere}", { sample: length === 1000 && mode === "unicode" }))
  }
  for (const depth of [1, 10, 100, 500, 1000, 5000]) result.push(make(`depth-${depth}`, "nesting", t =>
    Array.from({ length: depth }, (_, i) => `<div id="nest-${i}">`).join("") + `<p>${t(prose.repeat(50))}</p>` + "</div>".repeat(depth)))
  for (const decoration of ["slice", "clone"]) for (const padding of [0, 8, 28]) result.push(make(`box-${decoration}-${padding}`, "decorations", t =>
    `<div style="height:1800px;border:3px solid;padding:${padding}px;box-decoration-break:${decoration}">${Array.from({ length: 30 }, () => `<p>${t(prose)}</p>`).join("")}</div>`))
  for (const pages of [10, 100, 500, 1000]) result.push(make(`pages-${pages}`, "long-document", t =>
    Array.from({ length: pages }, (_, i) => `<section style="${i ? "break-before:page" : ""}"><h2>${t(`第 ${i + 1} 页`)}</h2><p>${t(prose)}</p></section>`).join(""), "", { expect: { pages }, sample: pages === 100 }))
  for (const side of ["left", "right", "recto", "verso"]) result.push(make(`break-${side}`, "forced-break", t =>
    `<article style="break-inside:avoid">${Array.from({ length: 12 }, (_, i) => `<section id="side-${i}" data-stress-side="${side}" style="break-before:${side}"><p>${t(`章节 ${i}`)}</p></section>`).join("")}</article>`))
  for (const rows of [1, 20, 200, 1000]) for (const span of [0, 3]) result.push(make(`table-${rows}-${span}`, "tables", t =>
    `<table id="table"><thead><tr><th colspan="3">${t("重复表头")}</th></tr></thead><tbody>${Array.from({ length: rows }, (_, i) =>
      `<tr>${(span === 0 ? i === 0 : i % span === 0) ? `<td rowspan="${span}">${t(`分组 ${i}`)}</td>` : ""}<td>${t(`行 ${i}`)}</td><td>${t(prose.repeat(i % 11 === 0 ? 15 : 1))}</td></tr>`).join("")}</tbody><tfoot><tr><td colspan="3">${t("唯一表尾")}</td></tr></tfoot></table>`,
  "td{font:12px/18px sans-serif}", { sample: rows === 20 && span === 3 }))
  for (const count of [1, 8, 32]) for (const policy of ["auto", "line", "block"]) result.push(make(`notes-${count}-${policy}`, "footnotes", t =>
    Array.from({ length: count }, (_, i) => `<p>${t(prose)}<a role="doc-noteref" href="#note-${i}"></a>${t(prose)}</p>`).join("") +
    Array.from({ length: count }, (_, i) => `<aside id="note-${i}" role="doc-footnote"><em><a href="https://example.test/source">${t(prose.repeat(i === 0 ? 30 : 1))}</a></em></aside>`).join(""),
  `@page{@footnote{max-height:35%}}aside{footnote-policy:${policy}}`, { expect: { footnotes: count }, sample: count === 8 && policy === "auto" }))
  for (const count of [10, 102]) {
    const c = make(`toc-${count}`, "toc", t => Array.from({ length: count }, (_, i) =>
      `<section style="break-before:page"><h2 id="章.${i}:节">${t(`中文长标题 ${i} ${prose}`)}</h2><p>${t(prose)}</p></section>`).join(""), "", { sample: count === 10 })
    c.input.toc = true; result.push(c)
  }
  for (const mode of ["scale", "error", "overflow"] as const) for (const kind of ["image", "grid", "flex", "table"]) {
    const id = `oversize-${kind}-${mode}`
    const c = make(id, "oversize", t => kind === "image" ? image(id, 10_000, 50_000) : kind === "table"
      ? `<table style="width:4000px"><tr><td>${t(prose)}</td><td>${t(prose)}</td></tr></table>`
      : `<div style="display:${kind};height:1800px;${kind === "grid" ? "grid-template-columns:1fr 1fr" : ""}"><p>${t(prose)}</p><p>${t(prose)}</p></div>`)
    c.input.oversizeMode = mode; c.expect = mode === "error" ? { error: "CONTENT_OVERSIZE" } : mode === "overflow" ? { overflow: true } : {}
    result.push(c)
  }
  for (const delay of [0, 20, 200]) for (const size of [30, 69, 100]) result.push(make(`resource-${size}-${delay}`, "resources", t =>
    `<p>${t(prose.repeat(7))}</p><figure><div style="width:${size}%;justify-self:center">${image(`r-${size}-${delay}`, 800, 651, delay)}</div></figure><p>${t(prose.repeat(12))}</p>`, "", { sample: delay === 200 && size === 69 }))
  if (hasFont) for (const delay of [20, 200]) result.push(make(`font-${delay}`, "resources", t =>
    `<p>${t("WWMW ilil Latin font changes wrapping. ".repeat(100))}</p>`, `@font-face{font-family:Stress;src:url('${assets}/font.ttf?delay=${delay}')}body{font-family:Stress,monospace}`))
  for (const kind of ["missing-image", "bad-image", "tall-header"]) {
    const c = make(`error-${kind}`, "resource-errors", t => `<p>${t(prose)}</p>` + (kind === "tall-header" ? "" :
      `<img src="${kind === "bad-image" ? "data:image/png;base64,broken" : assets + "/missing.png"}">`), "", { expect: { error: kind === "tall-header" ? "CONTENT_OVERSIZE" : "RESOURCE_FAILED" } })
    c.input.resourceMode = "error"
    if (kind === "tall-header") c.input.pageTemplate = { header: '<div style="height:500mm">Header</div>' }
    result.push(c)
  }
  result.push(make("empty", "empty", () => "<main></main>", "", { expect: { pages: 1, empty: true } }))
  for (const width of [30, 69, 100]) result.push(make(`regression-scaled-figure-${width}`, "discovered-regressions", t =>
    `<figure style="width:${width}%">${image(`scaled-${width}`, 800, 1500)}<figcaption>${t("图注")}</figcaption></figure>`,
    "@page{size:148mm 160mm;margin:18mm}body{font-size:9px;line-height:1.2}", { sample: true }))
  for (const mode of ["columns", "vertical", "absolute", "float"]) result.push(make(`probe-${mode}`, "capability-probes", t =>
    `<article style="${({ columns: "columns:2", vertical: "writing-mode:vertical-rl", absolute: "position:relative;height:100px", float: "" })[mode]}">` +
    `<p style="${mode === "absolute" ? "position:absolute;top:200px" : mode === "float" ? "float:left;width:60%" : ""}">${t(prose.repeat(100))}</p></article>`, "", { probe: true, sample: mode === "columns" }))
  for (let i = 0; i < count; i++) {
    const random = rng((seed + i) >>> 0), pick = <T>(items: T[]) => items[Math.floor(random() * items.length)]!
    const id = `seed-${seed + i}`, width = pick([70, 100, 148, 210]), height = pick([90, 160, 210, 297]), margin = pick([5, 8, 12, 18])
    const c = make(id, "seeded-mixed", t => {
      const blocks = Array.from({ length: 5 + Math.floor(random() * 25) }, (_, b) => {
        const text = () => t(prose.repeat(1 + Math.floor(random() * 10)))
        switch (pick(["p", "p", "list", "image", "table", "note", "box"])) {
          case "list": return `<ol start="${1 + b}" ${random() < .3 ? "reversed" : ""}><li>${text()}</li><li>${text()}</li></ol>`
          case "image": return `<figure style="width:${pick([30, 69, 100])}%">${image(`${id}-${b}`, pick([100, 800]), pick([50, 651, 1500]))}<figcaption>${t(`图 ${b}`)}</figcaption></figure>`
          case "table": return `<table><thead><tr><th>${t("表头")}</th></tr></thead><tbody><tr><td>${text()}</td></tr><tr><td>${text()}</td></tr></tbody></table>`
          case "note": return `<p>${text()}<span id="fn-${id}-${b}" class="stress-inline-note" data-stress-note>${t(prose.repeat(pick([1, 3, 10])))}</span>${text()}</p>`
          case "box": return `<blockquote style="margin:4px;padding:${pick([0, 4, 12])}px;border:1px solid;box-decoration-break:${pick(["slice", "clone"])}"><p>${text()}</p></blockquote>`
          default: return `<p style="orphans:${pick([1, 2, 3])};widows:${pick([1, 2, 3])};${random() < .15 ? "break-inside:avoid" : ""}">${text()}</p>`
        }
      }).join("")
      const depth = Math.floor(random() * 10)
      return "<section>".repeat(depth) + blocks + "</section>".repeat(depth)
    }, `@page{size:${width}mm ${height}mm;margin:${margin}mm}body{font-size:${pick([9, 13, 16, 24])}px;line-height:${pick([1.2, 1.5, 2])}}`)
    result.push(c)
  }
  return result
}
