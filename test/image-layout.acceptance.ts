import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { after, before, describe, it } from "node:test"
import puppeteer, { type Browser } from "puppeteer-core"
import { chromiumExecutable } from "./support/chromium.js"

describe("image dimensions and remaining page space", () => {
  let browser: Browser
  before(async () => { browser = await puppeteer.launch({ executablePath: await chromiumExecutable(), headless: true }) })
  after(async () => { await browser?.close() })

  for (const scenario of ["image", "image-width", "paragraph", "avoid-paragraph"] as const) {
    it(`paginates ${scenario} before content reaches the footer`, async () => {
      const page = await browser.newPage()
      try {
        await page.setContent('<!doctype html><main id="preview"></main>')
        const imageData = await page.evaluate(() => {
          const canvas = document.createElement("canvas")
          canvas.width = 800; canvas.height = 651
          return canvas.toDataURL().split(",")[1]!
        })
        await page.setCacheEnabled(false)
        await page.setRequestInterception(true)
        page.on("request", request => request.url().startsWith("https://images.test/figure.png")
          ? request.respond({ contentType: "image/png", headers: { "Cache-Control": "no-store" }, body: Buffer.from(imageData, "base64") })
          : request.continue())
        const bundle = await readFile("dist/index.js", "utf8")
        const result = await page.evaluate(async ({ bundle, scenario }) => {
          const url = URL.createObjectURL(new Blob([bundle], { type: "text/javascript" }))
          const { PaginatedView } = await import(url) as typeof import("../src/index.js")
          URL.revokeObjectURL(url)
          const isImage = scenario.startsWith("image")
          const image = `<figure><div style="width:69%;justify-self:center"><img ${scenario === "image-width" ? 'width="200"' : ""} src="https://images.test/figure.png"></div></figure>`
          const text = "Lattics 默认提供了项目、文章、卡片三个层次。这样的层次方式将可以实现几乎所有的内容创作场景，并且具有非常高的灵活度。".repeat(3)
          const paragraph = `<p data-test="paragraph">${text}</p>`
          const view = new PaginatedView(document.querySelector("#preview")!)
          try {
            const rendered = await view.render({
              source: `<section><div style="height:500px"></div>${isImage ? image : paragraph}</section>`,
              css: `@page{size:A5;margin:18mm 24mm 22mm 20mm}body{font:16px/24px sans-serif}p,figure{margin:0}figure{display:grid;break-inside:avoid}img{display:block;max-width:100%;height:auto}p{orphans:2;widows:2;${scenario === "avoid-paragraph" ? "break-inside:avoid" : ""}}`,
              pageTemplate: { footer: '<span data-pageweft-page></span>' }
            })
            const doc = rendered.frame.contentDocument!
            const paragraphs = [...doc.querySelectorAll<HTMLElement>('[data-test="paragraph"]')]
            let cloneHeight: number[] = []
            if (isImage) {
              const original = doc.querySelector("img")!
              const template = doc.createElement("template")
              template.innerHTML = original.outerHTML
              const clone = template.content.firstElementChild as HTMLImageElement
              // Re-fetch the same image to model a clone without a cached resource.
              clone.src += "?cold=1"
              original.after(clone)
              cloneHeight.push(clone.getBoundingClientRect().height)
              await clone.decode()
              cloneHeight.push(clone.getBoundingClientRect().height)
              clone.remove()
            }
            return {
              cloneHeight,
              pages: rendered.pageCount, overflow: rendered.report.diagnostics.pageOverflow,
              actualOverflow: rendered.pages.map(p => { const c = p.querySelector<HTMLElement>(".h2p-page-content")!; return c.scrollHeight - c.clientHeight }),
              imagePage: doc.querySelector("img")?.closest<HTMLElement>(".h2p-page")!.dataset.pageNumber,
              imageWidth: doc.querySelector("img")?.getBoundingClientRect().width,
              paragraphPages: paragraphs.map(p => p.closest<HTMLElement>(".h2p-page")!.dataset.pageNumber),
              textPreserved: paragraphs.map(p => p.textContent).join("") === text
            }
          } finally { view.destroy() }
        }, { bundle, scenario })
        assert.ok(result.actualOverflow.every(pixels => pixels <= 1), JSON.stringify(result))
        assert.equal(result.overflow.count, 0)
        assert.equal(result.pages, 2)
        if (scenario.startsWith("image")) {
          assert.equal(result.imagePage, "2")
          if (scenario === "image-width") assert.equal(result.imageWidth, 200, "Keep the authored image width")
          assert.equal(result.cloneHeight[0], result.cloneHeight[1], "Loading a cloned image must not change its reserved height")
        }
        else {
          assert.equal(result.textPreserved, true)
          assert.deepEqual(result.paragraphPages, scenario === "paragraph" ? ["1", "2"] : ["2"])
        }
      } finally { await page.close() }
    })
  }
})
