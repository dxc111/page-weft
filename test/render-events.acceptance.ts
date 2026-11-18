import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { createServer } from "node:http"
import { readFile } from "node:fs/promises"
import puppeteer, { type Browser } from "puppeteer-core"
import type { RenderEvent, RenderInput, RenderOptions, PaginationReport } from "../src/index.js"
import { chromiumExecutable } from "./support/chromium.js"
import { nodeLibrary } from "./support/library.js"

type Case = {
  input: RenderInput
  options?: Pick<RenderOptions, "scripts" | "timeoutMs">
  policy?: "continue" | "replace" | "throw"
  cancel?: "prepare" | "progress" | "export"
}
type Outcome = { events: RenderEvent[]; report?: PaginationReport; error?: string; unchangedAfterEnd: boolean }
const terminal = (event: RenderEvent) => ["completed", "failed", "cancelled"].includes(event.type)

describe("public render event contract across browser and Node", () => {
  let browser: Browser
  let url: string
  let executablePath: string
  const server = createServer(async (request, response) => {
    if (request.url === "/browser.js") {
      response.setHeader("content-type", "text/javascript")
      response.end(await readFile("dist/index.js", "utf8"))
    } else response.end('<!doctype html><div id="preview"></div>')
  })
  before(async () => {
    executablePath = await chromiumExecutable()
    browser = await puppeteer.launch({ executablePath, headless: true })
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
    const address = server.address()
    assert.ok(address && typeof address !== "string")
    url = `http://127.0.0.1:${address.port}`
  })
  after(async () => {
    await browser?.close()
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  })

  const run = async (mode: "browser" | "node", scenario: Case): Promise<Outcome> => {
    if (mode === "browser") {
      const page = await browser.newPage()
      try {
        await page.goto(url)
        return await page.evaluate(async scenario => {
          const entry = "/browser.js"
          const { PaginatedView, PageweftError } = await import(entry) as typeof import("../src/index.js")
          const view = new PaginatedView(document.querySelector("#preview")!)
          const controller = new AbortController()
          const events: RenderEvent[] = []
          const { html, ...layout } = scenario.input
          let report: PaginationReport | undefined
          let error: string | undefined
          try {
            const result = await view.render({ source: html, ...layout }, { ...scenario.options, signal: controller.signal,
              ...(scenario.policy ? { failurePolicy() {
                if (scenario.policy === "throw") throw new Error("policy failed")
                return scenario.policy === "replace"
                ? { action: "replace" as const, fragment: { html: "<p>Resource unavailable</p>" } }
                : { action: "continue" as const } } } : {}),
              onEvent(event) {
                events.push(event)
                if ((event.type === "stage" && event.stage === scenario.cancel) ||
                  (event.type === "progress" && scenario.cancel === "progress")) controller.abort("test cancellation")
              }
            })
            report = result.report
            if (!result.frame.isConnected || !result.printDocument.html.includes("h2p-page")) throw new Error("completion before preview")
          } catch (cause) { error = cause instanceof PageweftError ? cause.code : String(cause) }
          const count = events.length
          view.destroy()
          await new Promise(resolve => setTimeout(resolve, 50))
          return { events, ...(report ? { report } : {}), ...(error ? { error } : {}), unchangedAfterEnd: count === events.length }
        }, scenario)
      } finally { await page.close() }
    }
    const { renderPdf, PageweftError } = await nodeLibrary()
    const controller = new AbortController()
    const events: RenderEvent[] = []
    let report: PaginationReport | undefined
    let error: string | undefined
    try {
      const output = await renderPdf(scenario.input, { ...scenario.options, executablePath, signal: controller.signal,
        ...(scenario.policy ? { failurePolicy() {
          if (scenario.policy === "throw") throw new Error("policy failed")
          return scenario.policy === "replace"
          ? { action: "replace" as const, fragment: { html: "<p>Resource unavailable</p>" } }
          : { action: "continue" as const } } } : {}),
        onEvent: event => {
          events.push(event)
          if ((event.type === "stage" && event.stage === scenario.cancel) ||
            (event.type === "progress" && scenario.cancel === "progress")) controller.abort("test cancellation")
        }
      })
      assert.equal(new TextDecoder().decode(output.bytes.subarray(0, 5)), "%PDF-")
      report = output.report
    } catch (cause) { error = cause instanceof PageweftError ? cause.code : String(cause) }
    const count = events.length
    await new Promise(resolve => setTimeout(resolve, 50))
    return { events, ...(report ? { report } : {}), ...(error ? { error } : {}), unchangedAfterEnd: count === events.length }
  }

  for (const mode of ["browser", "node"] as const) {
    it(`${mode}: reports live warnings and progress across TOC passes, then completes once`, async () => {
      const result = await run(mode, { input: {
        html: '<h1 id="title">Title</h1><img src="data:image/png;base64,broken">' + '<p>Body</p>'.repeat(8),
        css: "p { break-after: page; }", toc: true
      } })
      assert.equal(result.error, undefined)
      assert.ok(result.report)
      assert.ok(result.events.some(event => event.type === "issue" && event.issue.code === "RESOURCE_IMAGE_FAILED"))
      assert.ok(result.events.some(event => event.type === "progress" && event.pass > 1 && event.currentPage > 0))
      assert.equal(result.events.filter(terminal).length, 1)
      const last = result.events.at(-1)
      assert.ok(last?.type === "completed")
      assert.equal(last.pageCount, result.report.pageCount)
      assert.equal(last.warningCount, result.report.diagnostics.warningCount)
      assert.ok(last.warningCount > 0)
      assert.equal(last.result, mode === "browser" ? "preview" : "pdf")
      assert.deepEqual(result.events.filter(event => event.type === "stage").map(event => event.stage),
        mode === "browser" ? ["prepare", "layout"] : ["prepare", "layout", "export"])
      assert.ok(result.unchangedAfterEnd)
    })

    it(`${mode}: reports a script problem before applying its continuation policy`, async () => {
      const result = await run(mode, { input: { html: '<h1>Prepared</h1><script>throw new Error("source failed")</script><script>setTimeout(() => dispatchEvent(new Event("html2pdf:ready")), 100)</script>' },
        options: { scripts: { enabled: true, ready: "signal" } }, policy: "continue" })
      assert.equal(result.error, undefined)
      const issues = result.events.filter(event => event.type === "issue").filter(event => event.issue.code === "SCRIPT_ERROR")
      assert.deepEqual(issues.map(event => event.issue.action), ["pending", "continue"])
      assert.equal(issues[0]?.issue.id, issues[1]?.issue.id)
      assert.ok(result.events.at(-1)?.type === "completed")
      assert.equal(result.events.filter(terminal).length, 1)
    })

    it(`${mode}: keeps replacement decisions visible in the final warning summary`, async () => {
      const result = await run(mode, { input: { html: '<h1>Prepared</h1><img src="data:image/png;base64,broken">' },
        options: { scripts: { enabled: true } }, policy: "replace" })
      assert.equal(result.error, undefined)
      assert.ok(result.events.some(event => event.type === "issue" && event.issue.action === "replace"))
      const last = result.events.at(-1)
      assert.ok(last?.type === "completed" && last.warningCount > 0)
      assert.ok(result.unchangedAfterEnd)
    })

    it(`${mode}: fatal preparation and layout failures never send completed`, async () => {
      for (const scenario of [
        { input: { html: '<script>throw new Error("fatal source")</script>' }, options: { scripts: { enabled: true } } },
        { input: { html: '<img src="data:image/png;base64,broken">', resourceMode: "error" as const } },
        { input: { html: '<p>Body</p>', pageTemplate: { header: '<div style="height:500mm">Too tall</div>' } } }
      ]) {
        const result = await run(mode, scenario)
        assert.ok(result.error)
        assert.equal(result.events.filter(terminal).length, 1)
        const last = result.events.at(-1)
        assert.ok(last?.type === "failed")
        assert.equal(last.error.code, result.error)
        assert.ok(result.unchangedAfterEnd)
      }
    })

    it(`${mode}: cancellation during preparation or pagination stops subsequent events`, async () => {
      for (const cancel of ["prepare", "progress"] as const) {
        const result = await run(mode, { input: { html: '<h1>Cancelled</h1>' + '<p>body</p>'.repeat(1000) }, cancel })
        assert.equal(result.error, "RENDER_ABORTED")
        assert.equal(result.events.filter(terminal).length, 1)
        assert.equal(result.events.at(-1)?.type, "cancelled")
        assert.ok(result.unchangedAfterEnd)
      }
    })

    it(`${mode}: policy exceptions and task timeouts produce one failed terminal`, async () => {
      const policy = await run(mode, { input: { html: '<script>throw new Error("source failed")</script>' },
        options: { scripts: { enabled: true } }, policy: "throw" })
      assert.equal(policy.error, "POLICY_FAILED")
      assert.equal(policy.events.at(-1)?.type, "failed")
      assert.equal(policy.events.filter(terminal).length, 1)
      const timeout = await run(mode, { input: { html: '<p>Waiting</p>' },
        options: { timeoutMs: 50, scripts: { enabled: true, ready: "signal", timeoutMs: 2000 } } })
      assert.equal(timeout.error, "RENDER_TIMEOUT")
      assert.equal(timeout.events.at(-1)?.type, "failed")
      assert.equal(timeout.events.filter(terminal).length, 1)
      assert.ok(policy.unchangedAfterEnd && timeout.unchangedAfterEnd)
    })
  }

  it("browser includes extension observer failures in the final warning summary", async () => {
    const page = await browser.newPage()
    try {
      await page.goto(url)
      const summaries = await page.evaluate(async () => {
        const entry = "/browser.js"
        const { PaginatedView } = await import(entry) as typeof import("../src/index.js")
        const view = new PaginatedView(document.querySelector("#preview")!)
        const outcomes = []
        try {
          for (const toc of [false, true]) for (const hook of ["prepared", "completed"]) {
            const events: RenderEvent[] = []
            const result = await view.render({ source: '<h1 id="a">Chapter</h1><p>Body</p>', toc }, {
              extensions: [{ id: "failing-observer", apiVersion: 1, observe(event) {
                if (event.type === hook) throw new Error("observer failed")
              } }],
              onEvent(event) { events.push(event) }
            })
            outcomes.push({ events, report: result.report })
          }
        } finally { view.destroy() }
        return outcomes
      })
      for (const { events, report } of summaries) {
        assert.ok(events.some(event => event.type === "issue" && event.issue.code === "EXTENSION_OBSERVER_FAILED"))
        const last = events.at(-1)
        assert.ok(last?.type === "completed" && last.warningCount > 0)
        assert.equal(last.warningCount, report.diagnostics.warningCount)
        assert.deepEqual(last.warnings, report.warnings)
        assert.ok(last.warnings.some(warning => warning.includes("observer failed")))
      }
    } finally { await page.close() }
  })

  it("browser supersession terminates only the old invocation", async () => {
    const page = await browser.newPage()
    try {
      await page.goto(url)
      const outcome = await page.evaluate(async () => {
        const entry = "/browser.js"
        const { PaginatedView } = await import(entry) as typeof import("../src/index.js")
        const view = new PaginatedView(document.querySelector("#preview")!)
        const oldEvents: RenderEvent[] = [], nextEvents: RenderEvent[] = []
        try {
          const old = view.render({ source: '<p>Old</p>' }, {
            scripts: { enabled: true, ready: "signal" }, onEvent(event) { oldEvents.push(event) }
          }).catch((error: Error & { code: string }) => error.code)
          const next = await view.render({ source: '<h1>New</h1>' }, { onEvent(event) { nextEvents.push(event) } })
          const code = await old
          const count = oldEvents.length
          await new Promise(resolve => setTimeout(resolve, 100))
          return { code, oldEvents, nextEvents, unchanged: count === oldEvents.length,
            text: next.frame.contentDocument!.querySelector("h1")!.textContent }
        } finally { view.destroy() }
      })
      assert.equal(outcome.code, "RENDER_SUPERSEDED")
      assert.equal(outcome.text, "New")
      assert.ok(outcome.unchanged)
      assert.equal(outcome.oldEvents.at(-1)?.type, "cancelled")
      assert.equal(outcome.nextEvents.at(-1)?.type, "completed")
      assert.equal(outcome.oldEvents.filter(terminal).length, 1)
      assert.equal(outcome.nextEvents.filter(terminal).length, 1)
    } finally { await page.close() }
  })

  it("Node cancellation at export never reports a generated PDF", async () => {
    const result = await run("node", { input: { html: "<p>Export</p>" }, cancel: "export" })
    assert.equal(result.error, "RENDER_ABORTED")
    assert.equal(result.events.at(-1)?.type, "cancelled")
    assert.equal(result.events.filter(terminal).length, 1)
  })
})
