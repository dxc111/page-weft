import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { after, before, describe, it } from "node:test"
import puppeteer, { type Browser } from "puppeteer-core"
import { chromiumExecutable } from "./support/chromium.js"

describe("image dimensions and remaining page space", () => {
  let browser: Browser
  before(async () => { browser = await puppeteer.launch({ executablePath: await chromiumExecutable(), headless: true }) })
  after(async () => { await browser?.close() })

  it("fills CJK fragments without regressing orphan constraints", async () => {
    const page = await browser.newPage()
    try {
      await page.setContent('<!doctype html><main></main>')
      const bundle = await readFile("dist/index.js", "utf8")
      const results = await page.evaluate(async bundle => {
        const url = URL.createObjectURL(new Blob([bundle], { type: "text/javascript" }))
        const { PaginatedView } = await import(url) as typeof import("../src/index.js")
        const view = new PaginatedView(document.querySelector("main")!)
        const results = []
        try {
          for (const [height, text] of [[400, "文".repeat(210) + "。" + "字".repeat(200)],
            [610, "引文<sup>12</sup>" + "文字".repeat(60)]] as const) {
            const result = await view.render({
              source: `<div style="height:${height}px"></div><p>${text}</p>`,
              css: "@page{size:A5;margin:20mm}body{font:16px/24px sans-serif}p{width:400px;margin:0;orphans:2;widows:2}sup{font-size:10px;line-height:0;vertical-align:super}", outline: false,
            })
            results.push([...result.frame.contentDocument!.querySelectorAll<HTMLElement>(".h2p-page-body p")].map(p => ({
              page: Number(p.closest<HTMLElement>(".h2p-page")!.dataset.pageNumber), height: p.clientHeight, text: p.textContent,
            })))
          }
        } finally { view.destroy(); URL.revokeObjectURL(url) }
        return results
      }, bundle)
      assert.equal(results[0]![0]!.height, 240, "punctuation must not discard a line that fits")
      assert.equal(results[0]!.map(p => p.text).join(""), "文".repeat(210) + "。" + "字".repeat(200))
      assert.equal(results[1]![0]!.page, 2, "one line plus a superscript cannot satisfy two orphans")
    } finally { await page.close() }
  })

  it("keeps paragraph continuations readable after reflowing them on the next page", async () => {
    const page = await browser.newPage()
    try {
      await page.setContent('<!doctype html><main id="preview"></main>')
      const bundle = await readFile("dist/index.js", "utf8")
      const results = await page.evaluate(async bundle => {
        const url = URL.createObjectURL(new Blob([bundle], { type: 'text/javascript' }))
        const { PaginatedView } = await import(url) as typeof import('../src/index.js')
        URL.revokeObjectURL(url)
        const view = new PaginatedView(document.querySelector('#preview')!)
        const text = '为了确保本地资料存储的安全性，研究者可以定期建立完整备份，也可以按文档修订的时间保存不同版本。遇到意外修改或文件丢失时，可以从备份中恢复到相应时间的全部内容。'
        const results = []
        try {
          for (const [widows, orphans, height, extraCss, paragraph = text] of [[2, 2, 550, ''], [3, 2, 570, ''], [2, 2, 610, ''], [1, 1, 550, ''],
            [2, 2, 550, '@page :left{margin:20mm 12mm}'],
            [2, 2, 550, '', 'Local backups preserve document history and protect your research. '.repeat(3)]] as const) {
            const result = await view.render({ source: `<section><div style="height:${height}px"></div><p class="paragraph">${paragraph}</p><figure>Backup &amp; Sync</figure></section>`,
              css: `@page{size:A5;margin:20mm}body{font:16px/24px sans-serif}p{margin:0;padding-left:1px;white-space:pre-wrap;orphans:${orphans};widows:${widows}}figure{height:160px;margin:0;break-inside:avoid}${extraCss}` })
            const fragments = [...result.frame.contentDocument!.querySelectorAll<HTMLElement>('.paragraph')]
            results.push({ widows, orphans, height, extraCss, lines: fragments.map(p => p.clientHeight / 24),
              pages: fragments.map(p => p.closest<HTMLElement>('.h2p-page')!.dataset.pageNumber),
              textPreserved: fragments.map(p => p.textContent).join('') === paragraph,
              splitWord: fragments.some((p, i) => i > 0 && /[a-z]$/i.test(fragments[i - 1]!.textContent!) && /^[a-z]/i.test(p.textContent!)),
              overflow: result.report.diagnostics.pageOverflow.count })
          }
        } finally { view.destroy() }
        return results
      }, bundle)
      for (const result of results) {
        assert.equal(result.textPreserved, true)
        assert.equal(result.splitWord, false, 'widow adjustment must preserve word boundaries')
        assert.equal(result.overflow, 0)
        if (result.lines.length > 1) {
          assert.ok(result.lines[0]! >= result.orphans, JSON.stringify(result))
          assert.ok(result.lines.at(-1)! >= result.widows, JSON.stringify(result))
        }
      }
      assert.deepEqual(results[0]!.lines, [2, 2])
      assert.deepEqual(results[1]!.pages, ['2'], 'a four-line paragraph cannot satisfy 2 orphans plus 3 widows')
      assert.deepEqual(results[3]!.lines, [3, 1], 'honor explicitly relaxed line constraints')
    } finally { await page.close() }
  })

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
          const text = "本报告包含了章节、段落、插图三个层次。这样的组织方式可以呈现不同类型的研究内容，并且方便读者查阅相关的资料与说明。".repeat(3)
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
