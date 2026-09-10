import assert from "node:assert/strict"
import { createServer } from "node:http"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { after, before, describe, it } from "node:test"
import puppeteer, { type Browser } from "puppeteer-core"
import { chromiumExecutable } from "./support/chromium.js"

const projectDirectory = process.cwd()
const files = new Map<string, readonly [string, string]>([
  ["/", ["dist/public/index.html", "text/html; charset=utf-8"]],
  ["/base.css", ["dist/public/base.css", "text/css; charset=utf-8"]],
  ["/studio.css", ["dist/public/studio.css", "text/css; charset=utf-8"]],
  ["/app.js", ["dist/public/app.js", "text/javascript; charset=utf-8"]],
  ["/browser.js", ["dist/index.js", "text/javascript; charset=utf-8"]]
])

const scriptFixture = `<!doctype html><html><body>
<main id="preview"></main>
<script type="module">
import { PaginatedView } from "/browser.js"
const view = new PaginatedView(document.querySelector("#preview"))
try {
  const result = await view.render({
    source: '<article><h1 id="before">before</h1><script>globalThis.__sourceRuns = (globalThis.__sourceRuns || 0) + 1; document.querySelector("#before").textContent = "script run " + globalThis.__sourceRuns; dispatchEvent(new Event("html2pdf:ready"))<\\/script></article>',
    css: 'article { font: 16px sans-serif }',
    format: 'A4', landscape: false, marginMm: 14, oversizeMode: 'scale', toc: true,
    scripts: { enabled: true, ready: 'signal', timeoutMs: 3000 }
  })
  globalThis.__SCRIPT_RESULT__ = {
    pageCount: result.pageCount,
    passes: result.report.toc.passes,
    title: result.report.toc.entries[0].title,
    text: result.frame.contentDocument.querySelector("#before")?.textContent
  }
  document.documentElement.dataset.status = "ready"
} catch (error) {
  document.documentElement.dataset.status = "error"
  document.documentElement.dataset.error = error instanceof Error ? error.message : String(error)
}
</script></body></html>`

const failureFixture = `<!doctype html><html><body>
<main id="preview"></main>
<script type="module">
import { PaginatedView } from "/browser.js"
const view = new PaginatedView(document.querySelector("#preview"))
try {
  const result = await view.render({
    source: '<article><p id="partial">before failure</p><script>document.querySelector("#partial").textContent = "stable partial"; throw new Error("source boom")<\\/script></article>',
    css: '', format: 'A4', landscape: false, marginMm: 14, oversizeMode: 'scale',
    scripts: { enabled: true, ready: 'load', timeoutMs: 3000 },
    failurePolicy: failure => failure.code === 'SCRIPT_ERROR' ? { action: 'continue' } : { action: 'abort' }
  })
  globalThis.__FAILURE_RESULT__ = {
    text: result.frame.contentDocument.querySelector("#partial")?.textContent,
    failures: result.report.diagnostics.preparation.failures
  }
  document.documentElement.dataset.status = "ready"
} catch (error) {
  document.documentElement.dataset.status = "error"
  document.documentElement.dataset.error = error instanceof Error ? error.message : String(error)
}
</script></body></html>`

const fallbackFixture = `<!doctype html><html><body>
<main id="preview"></main>
<script type="module">
import { PaginatedView } from "/browser.js"
const view = new PaginatedView(document.querySelector("#preview"))
try {
  const result = await view.render({
    source: '<article><h1>Resource fallback</h1><img id="broken" src="/missing-resource.png" alt="broken"></article>',
    css: '', format: 'A4', landscape: false, marginMm: 14, oversizeMode: 'scale',
    scripts: { enabled: true, ready: 'load', timeoutMs: 3000 },
    failurePolicy: failure => failure.code === 'RESOURCE_ERROR'
      ? { action: 'replace', fragment: { html: '<p id="fallback">resource replaced</p>' } }
      : { action: 'abort' }
  })
  globalThis.__FALLBACK_RESULT__ = {
    text: result.frame.contentDocument.querySelector("#fallback")?.textContent,
    broken: result.frame.contentDocument.querySelector("#broken") !== null,
    failures: result.report.diagnostics.preparation.failures
  }
  document.documentElement.dataset.status = "ready"
} catch (error) {
  document.documentElement.dataset.status = "error"
  document.documentElement.dataset.error = error instanceof Error ? error.message : String(error)
}
</script></body></html>`

const timeoutFixture = `<!doctype html><html><body>
<main id="preview"></main>
<script type="module">
import { PaginatedView } from "/browser.js"
const view = new PaginatedView(document.querySelector("#preview"))
try {
  const result = await view.render({
    source: '<article><p id="partial">before timeout</p><script>document.querySelector("#partial").textContent = "stable timeout snapshot"<\\/script></article>',
    css: '', format: 'A4', landscape: false, marginMm: 14, oversizeMode: 'scale',
    scripts: { enabled: true, ready: 'signal', timeoutMs: 80 },
    failurePolicy: failure => failure.code === 'SCRIPT_TIMEOUT' ? { action: 'continue' } : { action: 'abort' }
  })
  globalThis.__TIMEOUT_RESULT__ = {
    text: result.frame.contentDocument.querySelector("#partial")?.textContent,
    failures: result.report.diagnostics.preparation.failures
  }
  document.documentElement.dataset.status = "ready"
} catch (error) {
  document.documentElement.dataset.status = "error"
  document.documentElement.dataset.error = error instanceof Error ? error.message : String(error)
}
</script></body></html>`

const latestFixture = `<!doctype html><html><body>
<main id="preview"></main>
<script type="module">
import { PaginatedView } from "/browser.js"
const view = new PaginatedView(document.querySelector("#preview"))
const request = source => ({
  source, css: '', format: 'A4', landscape: false, marginMm: 14, oversizeMode: 'scale'
})
const first = view.render({
  ...request('<article><p id="first">first</p><script>setTimeout(() => dispatchEvent(new Event("html2pdf:ready")), 250)<\\/script></article>'),
  scripts: { enabled: true, ready: 'signal', timeoutMs: 2000 }
})
const second = view.render(request('<article><p id="second">second wins</p></article>'))
const [firstResult, secondResult] = await Promise.allSettled([first, second])
globalThis.__LATEST_RESULT__ = {
  firstStatus: firstResult.status,
  firstError: firstResult.status === 'rejected' ? firstResult.reason?.name : undefined,
  secondStatus: secondResult.status,
  text: document.querySelector('#preview iframe')?.contentDocument?.body.textContent
}
document.documentElement.dataset.status = "ready"
</script></body></html>`

const disabledScriptFixture = `<!doctype html><html><body>
<main id="preview"></main>
<script type="module">
import { PaginatedView } from "/browser.js"
const view = new PaginatedView(document.querySelector("#preview"))
const result = await view.render({
  source: '<article><script>globalThis.__inputScriptRan = true<\\/script><button id="unsafe" onclick="globalThis.__inputScriptRan = true">click</button><a id="link" href="javascript:globalThis.__inputScriptRan=true">link</a></article>',
  css: '', format: 'A4', landscape: false, marginMm: 14, oversizeMode: 'scale'
})
const frameWindow = result.frame.contentWindow
const button = result.frame.contentDocument.querySelector("#unsafe")
button.click()
globalThis.__DISABLED_RESULT__ = {
  ran: frameWindow.__inputScriptRan === true,
  onclick: button.getAttribute("onclick"),
  href: result.frame.contentDocument.querySelector("#link").getAttribute("href")
}
document.documentElement.dataset.status = "ready"
</script></body></html>`

describe("static browser studio", () => {
  let browser: Browser
  let url = ""
  const apiRequests: string[] = []
  const server = createServer(async (request, response) => {
    const pathname = new URL(request.url ?? "/", "http://localhost").pathname
    if (pathname.startsWith("/api/")) {
      apiRequests.push(pathname)
      response.writeHead(418).end("browser studio must not use an API")
      return
    }
    if (pathname === "/script-fixture") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" })
      response.end(scriptFixture)
      return
    }
    if (pathname === "/failure-fixture") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" })
      response.end(failureFixture)
      return
    }
    if (pathname === "/fallback-fixture") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" })
      response.end(fallbackFixture)
      return
    }
    if (pathname === "/timeout-fixture") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" })
      response.end(timeoutFixture)
      return
    }
    if (pathname === "/latest-fixture") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" })
      response.end(latestFixture)
      return
    }
    if (pathname === "/disabled-script-fixture") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" })
      response.end(disabledScriptFixture)
      return
    }
    const file = files.get(pathname)
    if (!file) {
      response.writeHead(404).end()
      return
    }
    response.writeHead(200, { "content-type": file[1] })
    response.end(await readFile(path.join(projectDirectory, file[0])))
  })

  it("settles superseded and destroyed renders while their iframe is loading", async () => {
    const page = await browser.newPage()
    try {
      await page.goto(url)
      const result = await page.evaluate(async () => {
        const entry = "/browser.js"
        const { PaginatedView } = await import(entry)
        const container = document.createElement("div")
        document.body.append(container)
        const view = new PaginatedView(container)
        const request = { source: "<p>latest</p>", css: "", format: "A4", landscape: false, marginMm: 14, oversizeMode: "scale" }
        const outcomes = []
        for (const action of ["supersede", "destroy"]) {
          let second: Promise<unknown> | undefined
          const observer = new MutationObserver(() => {
            if (!container.querySelector("iframe")) return
            observer.disconnect()
            if (action === "destroy") view.destroy()
            else second = view.render(request)
          })
          observer.observe(container, { childList: true })
          const first = view.render(request).then(() => "resolved", (error: Error) => error.name)
          outcomes.push(await Promise.race([first, new Promise((resolve) => setTimeout(() => resolve("pending"), 1000))]))
          await second
          view.destroy()
        }
        return outcomes
      })
      assert.deepEqual(result, ["PaginatedViewSupersededError", "PaginatedViewSupersededError"])
    } finally { await page.close() }
  })

  before(async () => {
    browser = await puppeteer.launch({
      executablePath: await chromiumExecutable(),
      headless: true,
      args: ["--no-first-run", "--no-default-browser-check"]
    })
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject)
      server.listen(0, "127.0.0.1", resolve)
    })
    const address = server.address()
    assert.ok(address && typeof address !== "string")
    url = `http://127.0.0.1:${address.port}`
  })

  after(async () => {
    await browser.close()
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
  })

  it("paginates in the host browser without calling a CLI or HTTP render interface", async () => {
    const page = await browser.newPage()
    const messages: string[] = []
    page.on("console", (message) => messages.push(`${message.type()}: ${message.text()}`))
    page.on("pageerror", (error) => messages.push(`pageerror: ${error instanceof Error ? error.message : String(error)}`))
    try {
      await page.goto(url, { waitUntil: "networkidle0" })
      await page.$eval("#toc", (element) => { element.closest("details")!.open = true })
      await page.click("#toc")
      await page.click("#render")
      try {
        await page.waitForFunction(() => document.querySelector("#status")?.textContent?.startsWith("完成"), {
          timeout: 10_000
        })
      } catch {
        const status = await page.$eval("#status", (element) => element.textContent)
        throw new Error(`浏览器预览未完成：${status}; ${messages.join("; ")}`)
      }
      const frame = page.frames().find((candidate) => candidate !== page.mainFrame())
      assert.ok(frame, "preview iframe was not created")
      assert.ok(await frame.$$eval(".h2p-page", (pages) => pages.length) >= 1)
      assert.ok(await frame.$("[data-pageweft-toc]"))
      assert.equal(await frame.$("[data-pageweft-navigation]"), null)
      assert.deepEqual(apiRequests, [])
    } finally {
      await page.close()
    }
  })

  it("executes source scripts once before paginating an inert stable snapshot", async () => {
    const page = await browser.newPage()
    try {
      await page.goto(`${url}/script-fixture`, { waitUntil: "networkidle0" })
      await page.waitForFunction(() => document.documentElement.dataset.status === "ready", { timeout: 10_000 })
      const result = await page.evaluate(() => (globalThis as typeof globalThis & {
        __SCRIPT_RESULT__: { pageCount: number; text: string; passes: number; title: string }
      }).__SCRIPT_RESULT__)
      assert.ok(result.pageCount >= 1)
      assert.equal(result.text, "script run 1")
      assert.equal(result.title, "script run 1")
      assert.ok(result.passes >= 2)
      assert.deepEqual(apiRequests, [])
    } finally {
      await page.close()
    }
  })

  it("lets the host continue from the stable snapshot after a source script failure", async () => {
    const page = await browser.newPage()
    try {
      await page.goto(`${url}/failure-fixture`, { waitUntil: "networkidle0" })
      await page.waitForFunction(() => document.documentElement.dataset.status === "ready", { timeout: 10_000 })
      const result = await page.evaluate(() => (globalThis as typeof globalThis & {
        __FAILURE_RESULT__: { text: string; failures: ReadonlyArray<{ code: string; action: string }> }
      }).__FAILURE_RESULT__)
      assert.equal(result.text, "stable partial")
      assert.deepEqual(result.failures.map(({ code, action }) => ({ code, action })), [
        { code: "SCRIPT_ERROR", action: "continue" }
      ])
    } finally {
      await page.close()
    }
  })

  it("lets the host replace a failed resource node with a fallback fragment", async () => {
    const page = await browser.newPage()
    try {
      await page.goto(`${url}/fallback-fixture`, { waitUntil: "networkidle0" })
      await page.waitForFunction(() => document.documentElement.dataset.status === "ready", { timeout: 10_000 })
      const result = await page.evaluate(() => (globalThis as typeof globalThis & {
        __FALLBACK_RESULT__: {
          text: string
          broken: boolean
          failures: ReadonlyArray<{ code: string; action: string }>
        }
      }).__FALLBACK_RESULT__)
      assert.equal(result.text, "resource replaced")
      assert.equal(result.broken, false)
      assert.deepEqual(result.failures.map(({ code, action }) => ({ code, action })), [
        { code: "RESOURCE_ERROR", action: "replace" }
      ])
    } finally {
      await page.close()
    }
  })

  it("routes a missing ready signal through the host Failure Policy", async () => {
    const page = await browser.newPage()
    try {
      await page.goto(`${url}/timeout-fixture`, { waitUntil: "networkidle0" })
      await page.waitForFunction(() => document.documentElement.dataset.status !== undefined, { timeout: 10_000 })
      const state = await page.evaluate(() => ({
        status: document.documentElement.dataset.status,
        error: document.documentElement.dataset.error,
        result: (globalThis as typeof globalThis & {
          __TIMEOUT_RESULT__?: { text: string; failures: ReadonlyArray<{ code: string; action: string }> }
        }).__TIMEOUT_RESULT__
      }))
      assert.equal(state.status, "ready", state.error)
      assert.equal(state.result?.text, "stable timeout snapshot")
      assert.deepEqual(state.result?.failures.map(({ code, action }) => ({ code, action })), [
        { code: "SCRIPT_TIMEOUT", action: "continue" }
      ])
    } finally {
      await page.close()
    }
  })

  it("keeps only the latest explicit browser render", async () => {
    const page = await browser.newPage()
    try {
      await page.goto(`${url}/latest-fixture`, { waitUntil: "networkidle0" })
      await page.waitForFunction(() => document.documentElement.dataset.status === "ready", { timeout: 10_000 })
      const result = await page.evaluate(() => (globalThis as typeof globalThis & {
        __LATEST_RESULT__: { firstStatus: string; firstError?: string; secondStatus: string; text?: string }
      }).__LATEST_RESULT__)
      assert.equal(result.firstStatus, "rejected")
      assert.equal(result.firstError, "PaginatedViewSupersededError")
      assert.equal(result.secondStatus, "fulfilled")
      assert.match(result.text ?? "", /second wins/)
      assert.doesNotMatch(result.text ?? "", /first/)
    } finally {
      await page.close()
    }
  })

  it("keeps scripts and executable attributes inert by default", async () => {
    const page = await browser.newPage()
    try {
      await page.goto(`${url}/disabled-script-fixture`, { waitUntil: "networkidle0" })
      await page.waitForFunction(() => document.documentElement.dataset.status === "ready", { timeout: 10_000 })
      const result = await page.evaluate(() => (globalThis as typeof globalThis & {
        __DISABLED_RESULT__: { ran: boolean; onclick: string | null; href: string | null }
      }).__DISABLED_RESULT__)
      assert.deepEqual(result, { ran: false, onclick: null, href: null })
    } finally {
      await page.close()
    }
  })
})
