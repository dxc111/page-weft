import assert from "node:assert/strict"
import path from "node:path"
import { after, before, describe, it } from "node:test"
import puppeteer, { type Browser, type Page } from "puppeteer-core"
import { chromiumExecutable } from "./support/chromium.js"

type ComplexState = Readonly<{
  pageCount: number
  sourceText: string
  outputText: string
  sourceIds: ReadonlyArray<string>
  outputIds: ReadonlyArray<string>
  overflowCount: number
  linkFragments: number
  missingLinkTargets: number
  tableFragments: number
  headCount: number
  footCount: number
  spanContinuations: number
  cloneDecorations: ReadonlyArray<Readonly<{ top: string; bottom: string; padding: string }>>
  scaledBoundsFit: boolean
  decisions: ReadonlyArray<string>
}>

const runtimePath = path.resolve("dist/public/render.js")
const normalize = (value: string) => value.replace(/\s+/g, " ").trim()

const render = async (
  page: Page,
  html: string,
  css: string,
  oversizeMode: "scale" | "overflow" = "overflow"
): Promise<ComplexState> => {
  await page.setContent("<!doctype html><html><head><meta charset=\"utf-8\"></head><body></body></html>")
  await page.emulateMediaType("print")
  await page.addScriptTag({ path: runtimePath, type: "module" })
  return page.evaluate(async (input) => {
    const source = new DOMParser().parseFromString(input.html, "text/html")
    const report = await (globalThis as typeof globalThis & {
      renderForPdf: (request: typeof input) => Promise<{
        pageCount: number
        diagnostics: {
          pageOverflow: { count: number }
          decisions: ReadonlyArray<{ code: string }>
        }
      }>
    }).renderForPdf(input)
    const output = document.querySelector<HTMLElement>(".h2p-output")!
    const ids = [...output.querySelectorAll<HTMLElement>("[id]")].map((node) => node.id)
    const links = [...output.querySelectorAll<HTMLAnchorElement>("a[href^=\"#\"]")]
    return {
      pageCount: report.pageCount,
      sourceText: (source.body.textContent ?? "").replace(/\s+/g, " ").trim(),
      outputText: (output.textContent ?? "").replace(/\s+/g, " ").trim(),
      sourceIds: [...source.querySelectorAll<HTMLElement>("[id]")].map((node) => node.id).sort(),
      outputIds: ids.sort(),
      overflowCount: report.diagnostics.pageOverflow.count,
      linkFragments: links.length,
      missingLinkTargets: links.filter((link) => !output.querySelector(link.hash)).length,
      tableFragments: output.querySelectorAll("table[data-h2p-table-fragment]").length,
      headCount: output.querySelectorAll("thead").length,
      footCount: output.querySelectorAll("tfoot").length,
      spanContinuations: output.querySelectorAll("[data-h2p-span-continuation]").length,
      cloneDecorations: [...output.querySelectorAll<HTMLElement>(".clone-box[data-h2p-container-fragment]")]
        .map((node) => {
          const style = getComputedStyle(node)
          return { top: style.borderTopWidth, bottom: style.borderBottomWidth, padding: style.paddingTop }
        }),
      scaledBoundsFit: [...output.querySelectorAll<HTMLElement>(".h2p-scaler")].every(node => {
        const bounds = node.getBoundingClientRect()
        const area = node.closest(".h2p-page-content")!.getBoundingClientRect()
        return bounds.bottom <= area.bottom + 1 && bounds.right <= area.right + 1
      }),
      decisions: report.diagnostics.decisions.map(({ code }) => code)
    }
  }, {
    html,
    css: `@page{size:A5;margin:12mm}${css}`,
    format: "A4",
    landscape: false,
    printBackground: true,
    marginMm: 12,
    oversizeMode
  })
}

describe("complex pagination scenarios", () => {
  let browser: Browser

  before(async () => {
    browser = await puppeteer.launch({
      executablePath: await chromiumExecutable(),
      headless: true,
      args: ["--no-first-run", "--no-default-browser-check"]
    })
  })
  after(async () => browser.close())

  it("conserves text, semantic wrappers, ids, and links through nested mixed flow", async () => {
    const page = await browser.newPage()
    const prose = "混合语义正文包含中文、emoji 👩🏽‍💻 和组合字符 é。".repeat(150)
    const nested = Array.from({ length: 18 }, (_, index) => `<li>子项 ${index + 1} ${prose.slice(0, 90)}</li>`).join("")
    try {
      const state = await render(page, `<article id="root">开始哨兵
        <section id="chapter"><p><strong id="emphasis"><em>${prose}</em></strong></p>
        <blockquote>引文开始 <ol><li>父项文字<ul>${nested}</ul>父项结尾</li></ol> 引文结束</blockquote>
        <p><a id="long-link" href="#target">${prose}</a></p><h2 id="target">链接目标</h2></section>
        结束哨兵</article>`, "body{font:13px/1.5 sans-serif}ol,ul{padding-left:8mm}")
      assert.equal(state.outputText, state.sourceText)
      assert.deepEqual(state.outputIds, state.sourceIds)
      assert.ok(state.linkFragments > 1)
      assert.equal(state.missingLinkTargets, 0)
      assert.equal(state.overflowCount, 0)
    } finally { await page.close() }
  })

  it("paginates multiple tbody sections with rowspan, colspan, thead, and tfoot", async () => {
    const page = await browser.newPage()
    const first = Array.from({ length: 36 }, (_, index) => `<tr>${index === 0
      ? '<th id="all-rows" rowspan="0" colspan="2">全组</th>' : ""}<td>A-${index + 1}</td><td>B-${index + 1}</td></tr>`).join("")
    const second = Array.from({ length: 36 }, (_, index) => `<tr>${index % 12 === 0
      ? `<th id="group-${index / 12}" rowspan="12" colspan="2">分组-${index / 12 + 1}</th>` : ""}<td>C-${index + 1}</td><td>D-${index + 1}</td></tr>`).join("")
    try {
      const state = await render(page, `<table id="ledger"><thead id="ledger-head"><tr><th colspan="4">复杂表头</th></tr></thead>
        <tbody id="body-a">${first}</tbody><tbody id="body-b">${second}</tbody>
        <tfoot id="ledger-foot"><tr><td colspan="4">唯一表尾</td></tr></tfoot></table>`,
      "body{font:11px/1.35 sans-serif}table{width:100%;border-collapse:collapse}th,td{border:1px solid;padding:2mm}")
      assert.ok(state.tableFragments > 1)
      assert.equal(state.headCount, state.tableFragments)
      assert.equal(state.footCount, 1)
      assert.ok(state.spanContinuations > 0)
      assert.equal(state.overflowCount, 0)
      assert.deepEqual(state.outputIds, state.sourceIds)
      for (const prefix of ["A", "B", "C", "D"]) for (let index = 1; index <= 36; index += 1) {
        assert.equal(state.outputText.match(new RegExp(`${prefix}-${index}(?!\\d)`, "g"))?.length, 1)
      }
    } finally { await page.close() }
  })

  it("keeps every decoration when box-decoration-break is clone", async () => {
    const page = await browser.newPage()
    const blocks = Array.from({ length: 42 }, (_, index) => `<p>克隆装饰块 ${index + 1} ${"正文".repeat(24)}</p>`).join("")
    try {
      const state = await render(page, `<section class="clone-box">${blocks}</section>`,
        "body{font:12px/1.4 sans-serif}.clone-box{border:4px solid;padding:12px;box-decoration-break:clone}.clone-box p{margin:0 0 6px}")
      assert.ok(state.cloneDecorations.length > 1)
      state.cloneDecorations.forEach((item) => assert.deepEqual(item, { top: "4px", bottom: "4px", padding: "12px" }))
      assert.equal(state.outputText, state.sourceText)
      assert.equal(state.overflowCount, 0)
    } finally { await page.close() }
  })

  it("paginates an oversized nested table without shrinking or losing its content", async () => {
    const page = await browser.newPage()
    const rows = Array.from({ length: 46 }, (_, index) => `<tr><td>内表-${index + 1}</td><td>嵌套高表格记录 TOKEN-N-${index + 1}</td></tr>`).join("")
    try {
      const state = await render(page, `<table><tbody><tr><td><table id="nested"><tbody>${rows}</tbody></table></td></tr></tbody></table><p>缩放表格后的尾随内容</p>`,
        "@page{size:A4;margin:15mm 14mm 18mm}body{font:13px/1.62 sans-serif}table{width:100%;margin:12px 0 18px;border-collapse:collapse;font-size:11.5px}td{border:1px solid;padding:5px 6px}", "scale")
      assert.equal(normalize(state.outputText), normalize(state.sourceText))
      assert.equal(state.decisions.includes("OVERSIZE_SCALED"), false)
      assert.ok(state.tableFragments > 1)
      assert.equal(state.overflowCount, 0)
      assert.equal(state.scaledBoundsFit, true)
      assert.deepEqual(state.outputIds, state.sourceIds)
    } finally { await page.close() }
  })

  it("lets the first page bleed while later pages keep their page margins", async () => {
    const page = await browser.newPage()
    try {
      await page.setContent("<!doctype html><html><head><meta charset=\"utf-8\"></head><body></body></html>")
      await page.emulateMediaType("print")
      await page.addScriptTag({ path: runtimePath, type: "module" })
      const state = await page.evaluate(async () => {
        const request = {
          html: `<section class="cover"><h1>满版封面</h1></section>
            <article><h2>正文</h2><p>${"正文页边距验证。".repeat(120)}</p></article>`,
          css: `@page {
              size: A4;
              margin: 16mm 14mm 18mm;
              @top-center { content: "REPORT HEADER"; }
              @bottom-center { content: "PAGE " counter(page) " / " counter(pages); }
            }
            @page:first {
              margin: 0;
              @top-center { content: none; }
              @bottom-center { content: none; }
            }
            body { margin: 0; font: 14px/1.6 sans-serif; }
            .cover {
              width: 210mm; height: 297mm; box-sizing: border-box;
              padding: 18mm; color: white; background: rgb(20, 58, 99);
              break-after: page;
            }
            article { box-sizing: border-box; }`,
          format: "A4" as const,
          landscape: false,
          printBackground: true,
          marginMm: 14,
          oversizeMode: "overflow" as const
        }
        const report = await (globalThis as typeof globalThis & {
          renderForPdf: (value: typeof request) => Promise<{
            pageCount: number
            diagnostics: { pageOverflow: { count: number } }
          }>
        }).renderForPdf(request)
        const pages = [...document.querySelectorAll<HTMLElement>(".h2p-page")]
        const firstBody = pages[0]?.querySelector<HTMLElement>(".h2p-page-body")?.getBoundingClientRect()
        const secondBody = pages[1]?.querySelector<HTMLElement>(".h2p-page-body")?.getBoundingClientRect()
        const cover = pages[0]?.querySelector<HTMLElement>(".cover")?.getBoundingClientRect()
        return {
          pageCount: report.pageCount,
          overflowCount: report.diagnostics.pageOverflow.count,
          firstBody: [firstBody?.width ?? 0, firstBody?.height ?? 0].map((pixels) => pixels * 25.4 / 96),
          secondBody: [secondBody?.width ?? 0, secondBody?.height ?? 0].map((pixels) => pixels * 25.4 / 96),
          cover: [cover?.width ?? 0, cover?.height ?? 0].map((pixels) => pixels * 25.4 / 96)
        }
      })

      assert.ok(state.pageCount >= 2)
      assert.equal(state.overflowCount, 0)
      assert.deepEqual(state.firstBody.map(Math.round), [210, 297])
      assert.deepEqual(state.cover.map(Math.round), [210, 297])
      assert.deepEqual(state.secondBody.map(Math.round), [182, 263])
    } finally { await page.close() }
  })
})
