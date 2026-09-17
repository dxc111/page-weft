import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { promisify } from "node:util"
import { it } from "node:test"
import { build } from "esbuild"
import puppeteer from "puppeteer-core"
import { integrationCode } from "../docs/src/playground/code.js"
import { chromiumExecutable } from "./support/chromium.js"
import { serveDirectory } from "./support/static-server.js"
import { PDFDict, PDFDocument, PDFName } from "pdf-lib"
import type { RenderOptions } from "../src/index.js"

it("runs both generated snippets using the documentation site's downloadable package", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "pageweft-docs-consumer-"))
  const exec = promisify(execFile)
  const browser = await puppeteer.launch({ executablePath: await chromiumExecutable(), headless: true })
  let site: Awaited<ReturnType<typeof serveDirectory>> | undefined
  try {
    await writeFile(path.join(directory, "package.json"), '{"private":true,"type":"module"}')
    await exec("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund",
      path.resolve("docs/dist/public/downloads/pageweft.tgz")], { cwd: directory, timeout: 180_000, maxBuffer: 4 * 1024 * 1024 })
    const request = {
      source: '<h1 data-bookmark="Saved project" data-level="1">Installed documentation example</h1><canvas width="40" height="40" aria-label="Painted chart"></canvas><img src="data:image/png;base64,broken" alt="Missing chart"><p id="ready">Pending</p><script>document.querySelector("#ready").textContent="Computed report"; dispatchEvent(new Event("html2pdf:ready"))</script>',
      css: 'h1 { color: navy; }', format: 'A5' as const, marginMm: 20, resourceMode: 'error' as const, minScale: 0.8,
      outline: { selector: '[data-bookmark]', titleAttribute: 'data-bookmark', levelAttribute: 'data-level' },
      pageTemplate: { header: 'Project header', footer: '<span data-pageweft-page></span>' }
    }
    const prepareSource = (source: Document) => {
      const context = source.querySelector('canvas')!.getContext('2d')!
      context.fillStyle = 'red'
      context.fillRect(0, 0, 40, 40)
    }
    const runtime: RenderOptions = { scripts: { enabled: true, ready: 'signal', timeoutMs: 5000 }, failurePolicy: failure =>
      failure.code === 'RESOURCE_ERROR' ? { action: 'replace', fragment: { html: '<p id="fallback">Chart unavailable</p>' } } : { action: 'abort' } }
    await writeFile(path.join(directory, "render.mjs"), integrationCode({ request, prepareSource, options: runtime }, "node"))
    const rendered = await exec(process.execPath, ["render.mjs"], { cwd: directory,
      env: { ...process.env, CHROMIUM_EXECUTABLE_PATH: await chromiumExecutable() }, timeout: 30_000 }).catch(error => {
      throw new Error(JSON.stringify({ directory, code: error.code, signal: error.signal, killed: error.killed,
        stdout: error.stdout, stderr: error.stderr, message: error.message }), { cause: error })
    })
    assert.match(rendered.stdout, /replace/)
    assert.equal((await readFile(path.join(directory, "document.pdf"))).subarray(0, 5).toString(), "%PDF-")
    const pdf = await PDFDocument.load(await readFile(path.join(directory, 'document.pdf')))
    assert.equal(pdf.getPageCount(), 1)
    assert.ok(pdf.catalog.lookup(PDFName.of('Outlines'), PDFDict))
    await writeFile(path.join(directory, "preview.js"), integrationCode({ request, prepareSource, options: runtime }, "browser"))
    await build({ absWorkingDir: directory, entryPoints: ["preview.js"], outfile: "browser.js",
      bundle: true, format: "esm", platform: "browser", target: "chrome120" })
    await writeFile(path.join(directory, "index.html"), '<!doctype html><div id="preview"></div><script type="module" src="./browser.js"></script>')
    site = await serveDirectory(directory)
    const page = await browser.newPage()
    await page.goto(site.url)
    await page.waitForFunction(() => document.querySelector<HTMLIFrameElement>("#preview iframe")?.contentDocument?.querySelector(".h2p-page"))
    assert.match(await page.$eval("#preview iframe", (node) =>
      (node as HTMLIFrameElement).contentDocument!.body.textContent), /Installed documentation example/)
    assert.equal(await page.$eval('#preview iframe', (node) =>
      (node as HTMLIFrameElement).contentDocument!.querySelector('[data-pageweft-header]')!.textContent), 'Project header')
    assert.equal(await page.$eval('#preview iframe', node => (node as HTMLIFrameElement).contentDocument!.querySelector('#ready')!.textContent), 'Computed report')
    assert.equal(await page.$eval('#preview iframe', node => (node as HTMLIFrameElement).contentDocument!.querySelector('#fallback')!.textContent), 'Chart unavailable')
    assert.match(await page.$eval('#preview iframe', (node) =>
      (node as HTMLIFrameElement).contentDocument!.querySelector('img[data-pageweft-canvas]')!.getAttribute('src')!), /^data:image\/png;base64,/)
    const guide = await readFile("docs/content/getting-started.md", "utf8")
    const nodeSnippet = /```js\n([\s\S]*?)```/.exec(guide)?.[1]
    const browserSnippet = /```ts\n([\s\S]*?)```/.exec(guide)?.[1]
    assert.ok(nodeSnippet && browserSnippet, "quick start must include both runnable examples")
    await writeFile(path.join(directory, "quick-start.mjs"), nodeSnippet)
    await exec(process.execPath, ["quick-start.mjs"], { cwd: directory,
      env: { ...process.env, CHROMIUM_EXECUTABLE_PATH: await chromiumExecutable() }, timeout: 30_000 })
    assert.equal((await readFile(path.join(directory, "hello.pdf"))).subarray(0, 5).toString(), "%PDF-")
    await writeFile(path.join(directory, "quick-start.ts"), browserSnippet)
    await build({ absWorkingDir: directory, entryPoints: ["quick-start.ts"], outfile: "quick-start.js",
      bundle: true, format: "esm", platform: "browser", target: "chrome120" })
    await writeFile(path.join(directory, "quick-start.html"), '<!doctype html><div id="preview"></div><script type="module" src="./quick-start.js"></script>')
    await page.goto(new URL("quick-start.html", site.url).href)
    await page.waitForFunction(() => document.querySelector<HTMLIFrameElement>("#preview iframe")?.contentDocument?.querySelector(".h2p-page"))
    assert.match(await page.$eval("#preview iframe", (node) =>
      (node as HTMLIFrameElement).contentDocument!.body.textContent), /Hello, Pageweft/)
  } finally {
    await browser.close()
    await site?.close()
    await rm(directory, { recursive: true, force: true })
  }
})
