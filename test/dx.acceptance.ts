import { nodeLibrary } from "./support/library.js"
import assert from "node:assert/strict"
import { createServer } from "node:http"
import { readFile } from "node:fs/promises"
import { after, before, describe, it } from "node:test"
import puppeteer, { type Browser } from "puppeteer-core"
import { chromiumExecutable } from "./support/chromium.js"

describe("developer-facing render contract", () => {
  let browser: Browser
  let url = ""
  const server = createServer(async (request, response) => {
    if (request.url === "/browser.js") {
      response.setHeader("content-type", "text/javascript")
      response.end(await readFile("dist/index.js", "utf8"))
    } else if (request.url === "/image.svg") {
      response.setHeader("content-type", "image/svg+xml")
      response.end('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="teal"/></svg>')
    } else response.end('<!doctype html><div id="preview"></div>')
  })
  before(async () => {
    browser = await puppeteer.launch({ executablePath: await chromiumExecutable(), headless: true })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const address = server.address()
    assert.ok(address && typeof address !== "string")
    url = `http://127.0.0.1:${address.port}`
  })
  after(async () => {
    await browser?.close()
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
  })

  it("loads lazy images before paginating an offscreen preview", async () => {
    const page = await browser.newPage()
    try {
      await page.goto(url)
      const result = await page.evaluate(async (imageUrl) => {
        const entry = "/browser.js"
        const { PaginatedView } = await import(entry) as typeof import("../src/index.js")
        const view = new PaginatedView(document.querySelector("#preview")!)
        try {
          const rendered = await view.render({ source: `<h1>Lazy image</h1><img loading="lazy" src="${imageUrl}">` }, { timeoutMs: 2000 })
          return { warnings: rendered.report.warnings, width: rendered.frame.contentDocument!.querySelector("img")!.naturalWidth }
        } finally { view.destroy() }
      }, `${url}/image.svg`)
      assert.deepEqual(result, { warnings: [], width: 20 })
    } finally { await page.close() }
  })

  it("uses defaults and preserves the successful view after invalid input, timeout or cancellation", async () => {
    const page = await browser.newPage()
    try {
      await page.goto(url)
      const result = await page.evaluate(async () => {
        const entry = "/browser.js"
        const { PaginatedView, PageweftError } = await import(entry) as typeof import("../src/index.js")
        const view = new PaginatedView(document.querySelector("#preview")!)
        const first = await view.render({ source: "<h1>Original</h1>" })
        const errors: string[] = []
        try { await view.render({ source: "<p>Invalid</p>", marginMm: -5 }) }
        catch (error) { if (error instanceof PageweftError) errors.push(error.code) }
        try { await view.render({ source: "<p>Waiting</p>" }, {
          timeoutMs: 40, scripts: { enabled: true, ready: "signal", timeoutMs: 1000 }
        }) } catch (error) { if (error instanceof PageweftError) errors.push(error.code) }
        const controller = new AbortController()
        const pending = view.render({ source: "<p>Cancelled</p>" }, { signal: controller.signal })
        controller.abort("caller reason")
        try { await pending } catch (error) {
          if (error instanceof PageweftError && error.cause === "caller reason") errors.push(error.code)
        }
        const retained = first.frame.isConnected && first.frame.contentDocument!.querySelector("h1")?.textContent === "Original"
        const second = await view.render({ source: "<h1>Replacement</h1>" }, { timeoutMs: 0 })
        const replaced = !first.frame.isConnected && second.frame.contentDocument!.querySelector("h1")?.textContent === "Replacement"
        const count = document.querySelectorAll("iframe").length
        const overflow = second.report.diagnostics.pageOverflow.count
        view.destroy()
        view.destroy()
        return { errors, retained, replaced, count, overflow, remaining: document.querySelectorAll("iframe").length }
      })
      assert.deepEqual(result, { errors: ["INPUT_INVALID", "RENDER_TIMEOUT", "RENDER_ABORTED"],
        retained: true, replaced: true, count: 1, overflow: 0, remaining: 0 })
    } finally { await page.close() }
  })

  it("cancels runtime loading and layout and releases all preview frames", async () => {
    const page = await browser.newPage()
    try {
      await page.goto(url)
      const outcomes = await page.evaluate(async () => {
        const entry = "/browser.js"
        const { PaginatedView, PageweftError } = await import(entry) as typeof import("../src/index.js")
        const container = document.querySelector("#preview")!
        const results = []
        for (const phase of ["runtime", "layout"]) {
          const view = new PaginatedView(container)
          const controller = new AbortController()
          const observers: MutationObserver[] = []
          const outer = new MutationObserver(() => {
            const frame = container.querySelector("iframe")
            if (!frame) return
            outer.disconnect()
            frame.addEventListener("load", () => {
              if (phase === "runtime" && frame.contentDocument!.querySelector("script")) {
                controller.abort()
                return
              }
              const inner = new MutationObserver(() => {
                const doc = frame.contentDocument!
                if ((phase === "runtime" && doc.querySelector("script")) ||
                  (phase === "layout" && doc.querySelector(".h2p-output"))) controller.abort()
              })
              observers.push(inner)
              inner.observe(frame.contentDocument!, { childList: true, subtree: true })
            }, { once: true })
          })
          observers.push(outer)
          outer.observe(container, { childList: true })
          try { await view.render({ source: "<p>body</p>".repeat(1000) }, { signal: controller.signal, timeoutMs: 0 }) }
          catch (error) { results.push(error instanceof PageweftError ? error.code : "unknown") }
          observers.forEach((observer) => observer.disconnect())
          view.destroy()
          results.push(String(container.querySelectorAll("iframe").length))
        }
        return results
      })
      assert.deepEqual(outcomes, ["RENDER_ABORTED", "0", "RENDER_ABORTED", "0"])
    } finally { await page.close() }
  })

  it("shares fallback results across adapters and preserves legacy controls", async () => {
    const page = await browser.newPage()
    try {
      await page.goto(url)
      const preview = await page.evaluate(async () => {
        const entry = "/browser.js"
        const { PaginatedView } = await import(entry) as typeof import("../src/index.js")
        const result = await new PaginatedView(document.querySelector("#preview")!).render({
          source: '<h1>Original</h1><img src="data:image/png;base64,broken">', toc: true,
          scripts: { enabled: true }, failurePolicy: [() => ({ action: "replace" as const, fragment: {
            html: '<h2 onmouseover="throw 1">Fallback</h2><script>throw 2</script>'
          } })][0]!
        })
        return result.report.toc
      })
      const { renderPdf } = await nodeLibrary()
      const output = await renderPdf({ html: '<h1>Original</h1><img src="data:image/png;base64,broken">', toc: true }, {
        executablePath: await chromiumExecutable(), scripts: { enabled: true },
        failurePolicy: () => ({ action: "replace", fragment: {
          html: '<h2 onmouseover="throw 1">Fallback</h2><script>throw 2</script>'
        } })
      })
      assert.deepEqual(output.report.toc, preview)
      assert.equal(output.report.diagnostics.pageOverflow.count, 0)
    } finally { await page.close() }
  })
})
