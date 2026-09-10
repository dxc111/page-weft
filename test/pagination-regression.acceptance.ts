import assert from "node:assert/strict"
import path from "node:path"
import { after, before, describe, it } from "node:test"
import puppeteer, { type Browser, type Page } from "puppeteer-core"
import { chromiumExecutable } from "./support/chromium.js"

type DomReport = Readonly<{
  pageCount: number
  text: string
  overflowPages: number
  ids: ReadonlyArray<string>
  strongText: string
  linkText: string
  linkFragments: number
  spanContinuations: number
  maxDepthOnPage: number
  decorations: ReadonlyArray<Readonly<{
    fragment: string
    borderTop: string
    borderBottom: string
    paddingTop: string
    paddingBottom: string
  }>>
}>

const runtimePath = path.resolve("dist/public/render.js")
const request = (html: string, css: string) => ({
  html,
  css,
  format: "A4",
  landscape: false,
  printBackground: true,
  marginMm: 12,
  oversizeMode: "overflow"
})

const render = async (page: Page, html: string, css: string): Promise<DomReport> => {
  await page.setContent("<!doctype html><html><head><meta charset=\"utf-8\"></head><body></body></html>")
  await page.emulateMediaType("print")
  await page.addScriptTag({ path: runtimePath, type: "module" })
  return page.evaluate(async (input) => {
    const report = await (globalThis as typeof globalThis & {
      renderForPdf: (value: typeof input) => Promise<{ pageCount: number }>
    }).renderForPdf(input)
    const output = document.querySelector<HTMLElement>(".h2p-output")!
    const pages = [...output.querySelectorAll<HTMLElement>(".h2p-page")]
    const decorations = [...output.querySelectorAll<HTMLElement>(".decorated[data-h2p-container-fragment]")]
      .map((node) => {
        const style = getComputedStyle(node)
        return {
          fragment: node.dataset.h2pContainerFragment ?? "",
          borderTop: style.borderTopWidth,
          borderBottom: style.borderBottomWidth,
          paddingTop: style.paddingTop,
          paddingBottom: style.paddingBottom
        }
      })
    return {
      pageCount: report.pageCount,
      text: output.textContent?.replace(/\s+/g, " ").trim() ?? "",
      overflowPages: pages.filter((page) => {
        const content = page.querySelector<HTMLElement>(".h2p-page-content")!
        return content.scrollHeight > content.clientHeight + 1
      }).length,
      ids: [...output.querySelectorAll<HTMLElement>("[id]")].map((node) => node.id),
      strongText: [...output.querySelectorAll("strong")].map((node) => node.textContent).join(""),
      linkText: [...output.querySelectorAll("a[href=\"#target\"]")].map((node) => node.textContent).join(""),
      linkFragments: output.querySelectorAll("a[href=\"#target\"]").length,
      spanContinuations: output.querySelectorAll("[data-h2p-span-continuation]").length,
      maxDepthOnPage: Math.max(0, ...pages.map((node) => node.querySelectorAll("[data-depth]").length)),
      decorations
    }
  }, request(html, `@page{size:A5;margin:12mm}${css}`))
}

describe("pagination content conservation", () => {
  let browser: Browser

  before(async () => {
    browser = await puppeteer.launch({
      executablePath: await chromiumExecutable(),
      headless: true,
      args: ["--no-first-run", "--no-default-browser-check"]
    })
  })

  after(async () => browser.close())

  it("preserves direct text around nested block children", async () => {
    const page = await browser.newPage()
    const nested = Array.from({ length: 36 }, (_, index) =>
      `<li>嵌套条目 ${index + 1}：${"分页正文".repeat(18)}</li>`
    ).join("")
    try {
      const result = await render(page, `
        <ol><li>父项开始哨兵 <ol>${nested}</ol> 父项结束哨兵</li></ol>
      `, "body{font:13px/1.5 sans-serif} ol{padding-left:8mm}")
      assert.match(result.text, /父项开始哨兵/)
      assert.match(result.text, /父项结束哨兵/)
      assert.ok(result.text.indexOf("父项开始哨兵") < result.text.indexOf("父项结束哨兵"))
    } finally {
      await page.close()
    }
  })

  it("preserves inline wrappers and emits every HTML id at most once", async () => {
    const page = await browser.newPage()
    const strongText = "加粗语义必须跨页保留。".repeat(260)
    const linkText = "链接语义必须跨页保留。".repeat(260)
    try {
      const result = await render(page, `
        <p><strong id="strong-marker">${strongText}</strong></p>
        <p><a id="long-link" href="#target">${linkText}</a></p>
        <h2 id="target">链接目标</h2>
      `, "body{font:14px/1.55 sans-serif} p{margin:0 0 4mm}")
      assert.equal(result.strongText, strongText)
      assert.equal(result.linkText, linkText)
      assert.ok(result.linkFragments > 1, "link fixture did not cross a page")
      assert.equal(new Set(result.ids).size, result.ids.length)
      assert.deepEqual(result.ids.filter((id) => id === "strong-marker"), ["strong-marker"])
      assert.deepEqual(result.ids.filter((id) => id === "long-link"), ["long-link"])
    } finally {
      await page.close()
    }
  })

  it("does not repeat a fixed ancestor height on every continuation page", async () => {
    const page = await browser.newPage()
    try {
      const result = await render(page, `
        <section class="fixed"><p>固定祖先中的短文本必须只出现一次。</p></section>
      `, "body{font:14px sans-serif}.fixed{height:400mm;border:1px solid #000;overflow:hidden}")
      assert.equal(result.text, "固定祖先中的短文本必须只出现一次。")
      assert.ok(result.pageCount <= 2, `fixed ancestor produced ${result.pageCount} pages`)
      assert.equal(result.overflowPages, 0)
    } finally {
      await page.close()
    }
  })

  it("slices container borders and padding at page boundaries", async () => {
    const page = await browser.newPage()
    const blocks = Array.from({ length: 36 }, (_, index) =>
      `<p>装饰分页块 ${index + 1}：${"边界正文".repeat(20)}</p>`
    ).join("")
    try {
      const result = await render(page, `<section class="decorated">${blocks}</section>`, `
        body{font:13px/1.45 sans-serif}.decorated{padding:12px;border:4px solid;margin:8px 0;box-decoration-break:slice}
        .decorated p{margin:0 0 8px}
      `)
      assert.ok(result.decorations.length > 1, "decoration fixture did not cross a page")
      assert.deepEqual(result.decorations.map(({ fragment }) => fragment), [
        "first",
        ...Array.from({ length: result.decorations.length - 2 }, () => "middle"),
        "last"
      ])
      assert.equal(result.decorations[0]?.borderTop, "4px")
      assert.equal(result.decorations[0]?.borderBottom, "0px")
      assert.equal(result.decorations.at(-1)?.borderTop, "0px")
      assert.equal(result.decorations.at(-1)?.borderBottom, "4px")
      result.decorations.slice(1, -1).forEach((fragment) => {
        assert.equal(fragment.paddingTop, "0px")
        assert.equal(fragment.paddingBottom, "0px")
      })
    } finally {
      await page.close()
    }
  })

  it("continues rowspan=0 cells across table fragments without duplicating content", async () => {
    const page = await browser.newPage()
    const rows = Array.from({ length: 48 }, (_, index) =>
      `<tr>${index === 0 ? '<th id="group" rowspan="0" colspan="2">跨页分组</th>' : ""}<td>行-${index + 1}</td><td>列B-${index + 1}</td></tr>`
    ).join("")
    try {
      const result = await render(page, `
        <table id="records"><thead id="record-head"><tr><th colspan="2">重复表头</th></tr></thead><tbody>${rows}</tbody></table>
      `, "body{font:12px/1.4 sans-serif}table{width:100%;border-collapse:collapse}th,td{border:1px solid;padding:3mm}")
      assert.ok(result.pageCount > 1, "rowspan fixture did not cross a page")
      assert.equal(result.overflowPages, 0)
      assert.ok(result.spanContinuations > 0, "rowspan cell did not get continuation fragments")
      assert.equal(result.text.match(/跨页分组/g)?.length, 1)
      for (let index = 1; index <= 48; index += 1) {
        assert.equal(result.text.match(new RegExp(`行-${index}(?!\\d)`, "g"))?.length, 1)
        assert.equal(result.text.match(new RegExp(`列B-${index}(?!\\d)`, "g"))?.length, 1)
      }
      assert.deepEqual(result.ids.filter((id) => id === "group"), ["group"])
      assert.deepEqual(result.ids.filter((id) => id === "record-head"), ["record-head"])
    } finally {
      await page.close()
    }
  })

  it("keeps list introductions with the first nested branch", async () => {
    const page = await browser.newPage()
    try {
      const nested = `<ol><li><p id="parent">Parent</p><ul><li><p id="child">Child</p>
        <ol><li><p id="leaf">Leaf</p>${"<p>Continued content</p>".repeat(45)}</li></ol>
        </li></ul></li></ol>`
      const result = await render(page, `<div style="height:650px"></div>${nested}`,
        "body{font:14px/24px sans-serif}p,ol,ul{margin:0}ol,ul{padding-left:20px}")
      const pages = await page.evaluate(() => ["parent", "child", "leaf"].map(id =>
        document.getElementById(id)!.closest<HTMLElement>(".h2p-page")!.dataset.pageNumber))
      assert.deepEqual(pages, ["2", "2", "2"])
      assert.equal(result.overflowPages, 0)
      assert.equal(result.text.match(/Continued content/g)?.length, 45)
    } finally { await page.close() }
  })

  it("completes a 500-level nested document without losing its leaf", async () => {
    const page = await browser.newPage()
    let nested = `<p>${"深层叶子文本".repeat(900)}</p>`
    for (let depth = 500; depth >= 1; depth -= 1) {
      nested = `<div data-depth="${depth}">${nested}</div>`
    }
    try {
      const result = await render(page, nested, "body{font:13px/1.45 sans-serif}")
      assert.match(result.text, /深层叶子文本/)
      assert.equal(result.maxDepthOnPage, 500)
      assert.equal(result.overflowPages, 0)
      assert.ok(result.pageCount < 20, `deep fixture produced ${result.pageCount} pages`)
    } finally {
      await page.close()
    }
  })
})
