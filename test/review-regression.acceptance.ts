import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { createServer } from "node:http"
import { after, before, describe, it } from "node:test"
import puppeteer, { type Browser, type Page } from "puppeteer-core"
import { PDFDocument } from "pdf-lib"
import type { PaginatedViewRequest } from "../src/index.js"
import { chromiumExecutable } from "./support/chromium.js"

const layout = {
  css: "@page{size:A5;margin:12mm}body{font:14px/20px sans-serif}",
  format: "A4", landscape: false, marginMm: 14, oversizeMode: "scale"
} as const
let fixtureUrl = ""

const renderView = async (page: Page, request: Partial<PaginatedViewRequest> & { source: string }, fallbackHtml?: string) => {
  await page.goto(fixtureUrl)
  const library = await readFile("dist/index.js", "utf8")
  return page.evaluate(async ({ library, request, fallbackHtml }) => {
    const url = URL.createObjectURL(new Blob([library], { type: "text/javascript" }))
    const { PaginatedView } = await import(url) as typeof import("../src/index.js")
    URL.revokeObjectURL(url)
    const result = await new PaginatedView(document.querySelector("#preview")!).render({ ...request,
      ...(fallbackHtml === undefined ? {} : {
        // Keep the callback anonymous so tsx does not inject a name helper across CDP.
        failurePolicy: [() => ({ action: "replace" as const, fragment: { html: fallbackHtml } })][0]!
      })
    })
    return result.report
  }, { library, request: { ...layout, ...request }, fallbackHtml })
}

describe("review regression boundaries", () => {
  let browser: Browser
  const server = createServer((_, response) => response.end('<!doctype html><main id="preview"></main>'))
  before(async () => {
    browser = await puppeteer.launch({ executablePath: await chromiumExecutable(), headless: true })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const address = server.address()
    assert.ok(address && typeof address !== "string")
    fixtureUrl = `http://127.0.0.1:${address.port}`
  })
  after(async () => {
    await browser?.close()
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
  })

  it("uses print media rules for the same preview and PDF directory", async () => {
    const page = await browser.newPage()
    const source = `<style media="screen">h1{color:red}</style>
      <style media="print">h1{font-style:italic}</style>
      <h1>Article</h1><div class="spacer"></div><h2 class="screen-only">Screen</h2><h2 class="print-only">Print</h2>`
    const css = `${layout.css}
      @layer content {
        @media screen { .spacer{height:250mm}.print-only{display:none} }
        @supports (display:block) { @media only print { .spacer{height:10mm}.screen-only{display:none} } }
      }
      @media not screen and (width:1px) { h1{color:green} }
      @media not print and (min-width:0px) { h1{color:red} }
      @media screen, print and (min-width:0px) { h1{font-weight:600} }
      h1::after{content:"screen, print"}`
    try {
      const preview = await renderView(page, { source, css, toc: true })
      const { renderPdf } = await import("../dist/node.js")
      const pdf = await renderPdf({ ...layout, html: source, css, toc: true, printBackground: true },
        { executablePath: await chromiumExecutable() })
      assert.equal((await PDFDocument.load(pdf.bytes)).getPageCount(), preview.pageCount)
      assert.equal(preview.pageCount, pdf.report.pageCount)
      assert.deepEqual(preview.toc, pdf.report.toc)
      assert.equal(preview.toc!.entries[0]!.children[0]!.title, "Print")
      const styles = await page.evaluate(() => {
        const frame = document.querySelector("iframe")!
        const heading = frame.contentDocument!.querySelector("h1")!
        const style = frame.contentWindow!.getComputedStyle(heading)
        return [style.color, style.fontStyle, style.fontWeight, frame.contentWindow!.getComputedStyle(heading, "::after").content]
      })
      assert.deepEqual(styles, ["rgb(0, 128, 0)", "italic", "600", '"screen, print"'])
    } finally { await page.close() }
  })

  it("preserves vector elements, IDs and order at the root and inside split containers", async () => {
    const page = await browser.newPage()
    const svg = (id: string) => `<svg id="${id}" xmlns="http://www.w3.org/2000/svg" width="80" height="40">
      <text x="0" y="20">${id}</text></svg>`
    try {
      const report = await renderView(page, {
        source: `${svg("ROOT")}<article><p>START</p>${svg("NESTED")}
          ${Array.from({ length: 24 }, (_, i) => `<p>Paragraph ${i} ${"body ".repeat(40)}</p>`).join("")}
          ${svg("END")}</article>`
      })
      const result = await page.evaluate(() => {
        const doc = document.querySelector("iframe")!.contentDocument!
        return [...doc.querySelectorAll(".h2p-output svg")].map((svg) => ({
          id: svg.id, text: svg.textContent!.trim(), namespace: svg.namespaceURI
        }))
      })
      assert.ok(report.pageCount > 1)
      assert.deepEqual(result, ["ROOT", "NESTED", "END"].map((id) => ({ id, text: id, namespace: "http://www.w3.org/2000/svg" })))
      assert.equal((report.diagnostics.pageOverflow as { count: number }).count, 0)
    } finally { await page.close() }
  })

  it("uses each physical page's margins while placing oversized content", async () => {
    const page = await browser.newPage()
    try {
      const report = await renderView(page, {
        source: '<div class="block">ONE</div><div class="block">TWO<a id="tail"></a></div><div class="block">THREE</div>',
        css: `${layout.css}@page:first{margin:0}.block{height:200mm}`
      })
      assert.equal(report.pageCount, 3)
      assert.equal((report.diagnostics.pageOverflow as { count: number }).count, 0)
      const decisions = report.diagnostics.decisions as Array<{ code: string; page: number }>
      assert.deepEqual(decisions.filter(({ code }) => code === "OVERSIZE_SCALED").map(({ page }) => page), [2, 3])
      assert.equal(await page.evaluate(() => document.querySelector("iframe")!.contentDocument!.querySelectorAll("#tail").length), 1)
      await renderView(page, { source: "<p>first</p>", css: `${layout.css}@page:first{margin:5mm}` })
      const paperWidth = await page.evaluate(() => document.querySelector("iframe")!.contentDocument!
        .querySelector(".h2p-page")!.getBoundingClientRect().width * 25.4 / 96)
      assert.ok(Math.abs(paperWidth - 148) < 0.1)
    } finally { await page.close() }
  })

  it("keeps the first ID of a chapter container that starts after the directory", async () => {
    const page = await browser.newPage()
    const paragraphs = Array.from({ length: 35 }, (_, i) => `<p>Paragraph ${i}: ${"body words ".repeat(30)}</p>`).join("")
    try {
      const report = await renderView(page, {
        source: `<nav data-pageweft-toc><a href="#chapter">Chapter</a></nav>
          <section id="chapter"><h1>Chapter</h1>${paragraphs}</section>`, toc: true
      })
      assert.equal(report.toc!.entries[0]!.page, 2)
      const target = await page.evaluate(() => {
        const doc = document.querySelector("iframe")!.contentDocument!
        return { ids: doc.querySelectorAll("#chapter").length,
          page: doc.getElementById("chapter")!.closest<HTMLElement>(".h2p-page")!.dataset.pageNumber }
      })
      assert.deepEqual(target, { ids: 1, page: "2" })
    } finally { await page.close() }
  })

  it("keeps normalized executable URLs inert in input, snapshots and fallbacks", async () => {
    const page = await browser.newPage()
    const source = '<a id="probe" href="java&#x09;script:parent.reviewMarker=1;void(0)">probe</a>'
      + '<a id="safe" href="#probe">safe</a>'
      + '<svg><a href="java&#x0a;script:void(0)" xlink:href="java&#x0d;script:void(0)">svg</a></svg>'
    try {
      for (const mode of ["disabled", "snapshot", "fallback"]) {
        await renderView(page, {
          source: mode === "fallback" ? '<img src="data:image/png;base64,broken">' : source,
          scripts: { enabled: mode !== "disabled" }
        }, mode === "fallback" ? source : undefined)
        const result = await page.evaluate(async () => {
          const doc = document.querySelector("iframe")!.contentDocument!
          const probe = doc.querySelector<HTMLAnchorElement>("#probe")!
          probe.click()
          await new Promise((resolve) => setTimeout(resolve, 20))
          return {
            ran: "reviewMarker" in globalThis,
            href: probe.getAttribute("href"),
            safe: doc.querySelector("#safe")!.getAttribute("href"),
            executable: [...doc.querySelectorAll("[href], [xlink\\:href]")].some((node) =>
              [...node.attributes].some(({ value }) => /java[\t\r\n]*script:/i.test(value)))
          }
        })
        assert.deepEqual(result, { ran: false, href: null, safe: "#probe", executable: false })
      }
    } finally { await page.close() }
  })
})
