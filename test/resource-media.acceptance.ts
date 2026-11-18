import assert from "node:assert/strict"
import { createServer } from "node:http"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { after, before, describe, it } from "node:test"
import puppeteer, { type Browser, type Page } from "puppeteer-core"
import { chromiumExecutable } from "./support/chromium.js"
import type { PaginatedViewRequest } from "../src/index.js"
import { nodeLibrary } from "./support/library.js"
import { PDFDocument, PDFName, PDFRawStream } from "pdf-lib"

describe("CSS resources and sanitized media", () => {
  let browser: Browser, page: Page, origin: string
  let requests: string[] = []
  const completed = new Set<string>()
  const server = createServer(async (request, response) => {
    requests.push(request.url!)
    if (request.url === "/browser.js") { response.setHeader("Content-Type", "text/javascript"); response.end(await readFile("dist/index.js")); return }
    if (request.url!.startsWith("/slow")) {
      await new Promise(resolve => setTimeout(resolve, 400))
      completed.add(request.url!)
      response.setHeader("Content-Type", "image/svg+xml"); response.end('<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30"><rect width="30" height="30" fill="red"/></svg>'); return
    }
    if (request.url!.startsWith("/missing")) { response.statusCode = 404; response.end("missing"); return }
    response.end('<!doctype html><main></main>')
  })
  before(async () => {
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
    const address = server.address(); assert.ok(address && typeof address !== "string")
    origin = `http://127.0.0.1:${address.port}`
    browser = await puppeteer.launch({ executablePath: await chromiumExecutable(), headless: true })
    page = await browser.newPage(); await page.goto(origin)
  })
  after(async () => { await browser?.close(); await new Promise<void>(resolve => server.close(() => resolve())) })
  const render = (request: PaginatedViewRequest, scripts = false, signal = false, timeoutMs?: number) => page.evaluate(async ({ request, scripts, signal, timeoutMs }) => {
    const entry = "/browser.js"
    const { PaginatedView } = await import(entry) as typeof import("../src/index.js")
    const view = new PaginatedView(document.querySelector("main")!)
    const issues: import("../src/index.js").RenderEvent[] = []
    const started = performance.now()
    try {
      const result = await view.render(request, { ...(scripts ? { scripts: { enabled: true, ready: signal ? "signal" : "load" } as const } : {}),
        ...(timeoutMs === undefined ? {} : { timeoutMs }), onEvent(event) { issues.push(event) } })
      return { report: result.report, html: result.printDocument.html, ms: performance.now() - started, issues, error: null }
    } catch (error) { return { error: { code: (error as { code?: string }).code, message: String(error) }, issues } }
    finally { view.destroy() }
  }, { request, scripts, signal, timeoutMs })
  for (const location of ["body", "pseudo", "template"] as const) {
    for (const resourceMode of ["warn", "error"] as const) it(`${location} background 404 obeys ${resourceMode}`, async () => {
      const url = `${origin}/missing-${location}.png`
      const rule = `background-image:url("${url}")`
      const request: PaginatedViewRequest = { source: '<div class="photo">BODY</div>', resourceMode,
        css: location === "body" ? `.photo{${rule}}` : location === "pseudo" ? `.photo::before{content:"";display:block;width:30px;height:30px;${rule}}` : "",
        ...(location === "template" ? { pageTemplate: { header: `<span style="${rule.replaceAll('"', "'")};width:30px;height:30px"></span>` } } : {}) }
      const result = await render(request)
      if (resourceMode === "error") { assert.equal(result.error?.code, "RESOURCE_FAILED"); assert.ok(result.error?.message.includes(url)) }
      else {
        assert.equal(result.error, null)
        assert.ok(result.report?.warnings.some(w => w.includes(url)))
        assert.ok(result.report?.diagnostics.decisions.some(d => d.code === "RESOURCE_BACKGROUND_FAILED" && d.sourceRef))
      }
    })
    it(`awaits delayed ${location} backgrounds before completing`, async () => {
      const rule = `background-image:url("${origin}/slow-${location}.svg")`
      const result = await render({ source: '<div class="photo">BODY</div>', resourceMode: "error",
        css: location === "body" ? `.photo{${rule}}` : location === "pseudo" ? `.photo::after{content:"";display:block;width:30px;height:30px;${rule}}` : "",
        ...(location === "template" ? { pageTemplate: { header: `<span style="${rule.replaceAll('"', "'")};width:30px;height:30px"></span>` } } : {}) })
      assert.equal(result.error, null)
      assert.ok(result.ms! >= 350, `completed after ${result.ms} ms`)
    })
  }
  for (const [name, selector, source, template] of [
    ["page-body", ".h2p-page-body .photo", '<div class="photo">BODY</div>', false],
    ["page-body-template", ".h2p-page-body .photo", '<div class="photo">BODY</div>', true],
    ["page-pseudo", ".h2p-page-body .photo::before", '<div class="photo">BODY</div>', false],
    ["fragment", ".photo[data-h2p-fragment]", '<p class="photo">' + 'BODY '.repeat(1600) + '</p>', false]
  ] as const) {
    const requestFor = (url: string, resourceMode: "warn" | "error"): PaginatedViewRequest => ({
      source, resourceMode, ...(template ? { pageTemplate: {} } : {}),
      css: `${selector}{content:"";display:block;min-height:30px;background-image:url("${url}")}`
    })
    for (const mode of ["warn", "error"] as const) it(`checks final ${name} backgrounds in ${mode} mode`, async () => {
      const url = `${origin}/missing-final-${name}-${mode}.png`
      const result = await render(requestFor(url, mode))
      if (mode === "error") {
        assert.equal(result.error?.code, "RESOURCE_FAILED")
        assert.ok(result.error?.message.includes(url))
      } else {
        assert.equal(result.error, null)
        assert.equal(result.report?.warnings.filter(w => w.includes(url)).length, 1)
        const decision = result.report?.diagnostics.decisions.find(d => "url" in d && d.url === url)
        assert.equal(decision?.code, "RESOURCE_BACKGROUND_FAILED")
        assert.ok(decision?.sourceRef?.startsWith("source-"))
        assert.equal(decision?.page, 1)
        if (name === "page-pseudo") {
          assert.ok(decision && "pseudo" in decision)
          assert.equal(decision.pseudo, "::before")
        }
        assert.equal(result.issues?.filter(e => e.type === "issue" && e.issue.message.includes(url)).length, 1)
      }
    })
    it(`waits for backgrounds first activated by final ${name} styles`, async () => {
      const pathname = `/slow-final-${name}.svg`
      const result = await render(requestFor(origin + pathname, "error"))
      assert.equal(result.error, null)
      assert.ok(completed.has(pathname), "render completed before the final background response")
      assert.ok(result.ms! >= 350, `completed after ${result.ms} ms`)
    })
  }
  it("does not duplicate source background warnings across printed fragments", async () => {
    const url = `${origin}/missing-shared-fragments.png`
    const result = await render({ source: '<section class="photo">' + '<p>BODY</p>'.repeat(80) + '</section>',
      css: `.photo{background-image:url("${url}")}`, resourceMode: "warn", pageTemplate: {} })
    assert.equal(result.error, null)
    assert.ok(result.report!.pageCount > 1)
    assert.equal(result.report?.warnings.filter(w => w.includes(url)).length, 1)
    assert.equal(result.issues?.filter(e => e.type === "issue" && e.issue.message.includes(url)).length, 1)
  })
  it("keeps the render deadline while waiting for a final body background", async () => {
    const result = await render({ source: '<div class="photo">BODY</div>', resourceMode: "error",
      css: `.h2p-page-body .photo{background-image:url("${origin}/slow-final-deadline.svg")}` }, false, false, 150)
    assert.equal(result.error?.code, "RENDER_TIMEOUT")
  })
  it("deduplicates deep-cloned source failures beyond the report summary limit", async () => {
    const url = `${origin}/missing-deep-clones.png`
    const result = await render({ source: '<section>' + '<span class="photo">BODY</span>'.repeat(110) + '</section>',
      css: `.photo{background-image:url("${url}")}`, resourceMode: "warn", pageTemplate: {} })
    assert.equal(result.error, null)
    assert.equal(result.report?.diagnostics.warningCount, 110)
    assert.equal(result.report?.warnings.length, 100)
    assert.equal(result.issues?.filter(e => e.type === "issue" && e.issue.message.includes(url)).length, 110)
  })
  it("keeps distinct final background failures within the same source container", async () => {
    const url = `${origin}/missing-final-siblings.png`
    const result = await render({ source: '<section><span class="photo">ONE</span><span class="photo">TWO</span></section>',
      css: `.h2p-page-body .photo{background-image:url("${url}")}`, resourceMode: "warn" })
    assert.equal(result.error, null)
    assert.equal(result.report?.diagnostics.warningCount, 2)
    assert.equal(result.issues?.filter(e => e.type === "issue" && e.issue.message.includes(url)).length, 2)
  })
  for (const mode of ["warn", "error"] as const) it(`retains template resource precedence over overflow in ${mode} mode`, async () => {
    const url = `${origin}/missing-oversize-template-${mode}.png`
    const result = await render({ source: '<p>BODY</p>', resourceMode: mode,
      pageTemplate: { header: `<div style="height:500mm;background-image:url('${url}')">HEADER</div>` } })
    assert.equal(result.error?.code, mode === "error" ? "RESOURCE_FAILED" : "CONTENT_OVERSIZE")
    if (mode === "error") assert.ok(result.error?.message.includes(url))
    else assert.equal(result.issues?.filter(e => e.type === "issue" && e.issue.message.includes(url)).length, 1)
  })
  it("uses only the selected image-set density and unsupported MIME alternatives", async () => {
    for (const deviceScaleFactor of [1, 2]) {
      await page.setViewport({ width: 1000, height: 800, deviceScaleFactor })
      const good = `${origin}/slow-set-${deviceScaleFactor}.svg`, missing = `${origin}/missing-unselected.png`
      const options = deviceScaleFactor === 1 ? `url("${good}") 1x,url("${missing}") 2x` : `url("${missing}") 1x,url("${good}") 2x`
      const result = await render({ source: '<div class="photo">BODY</div>', resourceMode: "error",
        css: `.photo{background-image:image-set(url("${missing}") type("image/unsupported"),${options})}` })
      assert.equal(result.error, null)
    }
    await page.setViewport({ width: 1000, height: 800, deviceScaleFactor: 1 })
  })
  it("checks generated backgrounds on display:contents hosts", async () => {
    const result = await render({ source: '<div class="photo">BODY</div>', resourceMode: "error",
      css: `.photo{display:contents}.photo::before{content:"";display:block;width:30px;height:30px;background:url(${origin}/missing-contents.png)}` })
    assert.equal(result.error?.code, "RESOURCE_FAILED")
    requests = []
    const hidden = await render({ source: '<aside hidden><div class="photo">HIDDEN</div></aside><p>BODY</p>', resourceMode: "error",
      css: `.photo{display:contents}.photo::before{content:"";display:block;width:30px;height:30px;background:url(${origin}/missing-hidden.png)}` })
    assert.equal(hidden.error, null)
    assert.ok(!requests.includes("/missing-hidden.png"))
  })
  it("publishes one located issue for each removed template medium", async () => {
    const result = await render({ source: '<p>BODY</p>', pageTemplate: { header: '<iframe id="template-player"></iframe>' } })
    assert.equal(result.error, null)
    const issues = result.issues?.filter(event => event.type === "issue")
    assert.equal(issues?.length, 1)
    assert.equal(issues?.[0]?.issue.code, "CONTENT_MEDIA_REMOVED")
    assert.equal(issues?.[0]?.issue.page, 1)
  })
  it("blocks dynamically created players while preserving the caller's own preparation script", async () => {
    requests = []
    const result = await render({ source: `<p id="body">BODY</p><script>
      const frame=document.createElement('iframe');frame.src='${origin}/player';document.body.append(frame);
      document.querySelector('#body').textContent='PREPARED';</script>` }, true)
    assert.equal(result.error, null)
    assert.ok(result.html?.includes("PREPARED"))
    assert.ok(!requests.includes("/player"))
    assert.ok(result.report?.diagnostics.decisions.some(d => d.code === "CONTENT_MEDIA_REMOVED"))
    requests = []
    const inline = await render({ source: `<p>BODY</p><script>
      const frame=document.createElement('iframe');
      frame.srcdoc='<script>fetch("${origin}/srcdoc-executed")<\\/script>';
      document.body.append(frame);
      setTimeout(()=>dispatchEvent(new Event('html2pdf:ready')),200);</script>` }, true, true)
    assert.equal(inline.error, null)
    assert.ok(!requests.includes("/srcdoc-executed"))
    assert.ok(inline.report?.diagnostics.decisions.some(d => d.code === "CONTENT_MEDIA_REMOVED"))
  })
  it("preserves Node strict resource behavior and static media replacements in the actual PDF", async () => {
    const { renderPdf } = await nodeLibrary()
    const options = { executablePath: await chromiumExecutable(), allowRemoteResources: true }
    await assert.rejects(renderPdf({ html: '<p>BODY</p>', css: `p{background:url(${origin}/missing-node.png)}`, resourceMode: "error" }, options),
      (error: unknown) => (error as { code: string }).code === "RESOURCE_FAILED")
    await assert.rejects(renderPdf({ html: '<p>BODY</p>', css: `.h2p-page-body p{background:url(${origin}/missing-final-node.png)}`, resourceMode: "error" }, options),
      (error: unknown) => (error as { code: string }).code === "RESOURCE_FAILED")
    await assert.rejects(renderPdf({ html: '<iframe id="player"></iframe>', resourceMode: "error" }, options),
      (error: unknown) => (error as { code: string }).code === "RESOURCE_FAILED")
    const png = await page.evaluate(() => { const c = document.createElement("canvas"); c.width = c.height = 30
      const ctx = c.getContext("2d")!; ctx.fillStyle = "red"; ctx.fillRect(0, 0, 30, 30); return c.toDataURL() })
    const result = await renderPdf({ html: `<a href="https://example.org/watch"><img src="${png}"><span>STATIC MEDIA TITLE</span></a>`, resourceMode: "error" }, options)
    assert.equal(result.report.warnings.length, 0)
    const pdf = await PDFDocument.load(result.bytes)
    assert.ok(pdf.context.enumerateIndirectObjects().some(([, object]) => object instanceof PDFRawStream &&
      object.dict.get(PDFName.of("Subtype")) === PDFName.of("Image")))
    assert.ok(new TextDecoder().decode(result.bytes).includes("https://example.org/watch"))
    if (process.env.PAGEWEFT_COMPAT_OUTPUT) {
      await mkdir(process.env.PAGEWEFT_COMPAT_OUTPUT, { recursive: true })
      await writeFile(`${process.env.PAGEWEFT_COMPAT_OUTPUT}/static-media.pdf`, result.bytes)
    }
  })
  for (const scripts of [false, true]) it(`diagnoses removed iframe/object/embed with scripts ${scripts}`, async () => {
    requests = []
    const source = `<p>BODY</p><iframe id="player" src="${origin}/player"></iframe><object data="${origin}/object"></object><embed src="${origin}/embed">`
    const result = await render({ source }, scripts)
    assert.equal(result.error, null)
    assert.equal(result.report?.diagnostics.decisions.filter(d => d.code === "CONTENT_MEDIA_REMOVED").length, 3)
    assert.ok(result.report?.warnings.some(w => w.includes("player")))
    assert.ok(!result.html?.includes("<iframe"))
    assert.ok(!requests.some(url => ["/player", "/object", "/embed"].includes(url)), "removed media must never execute or load")
    const strict = await render({ source, resourceMode: "error" }, scripts)
    assert.equal(strict.error?.code, "RESOURCE_FAILED")
  })
})
