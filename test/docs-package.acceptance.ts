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

it("runs both generated snippets using the documentation site's downloadable package", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "pageweft-docs-consumer-"))
  const exec = promisify(execFile)
  const browser = await puppeteer.launch({ executablePath: await chromiumExecutable(), headless: true })
  let site: Awaited<ReturnType<typeof serveDirectory>> | undefined
  try {
    await writeFile(path.join(directory, "package.json"), '{"private":true,"type":"module"}')
    await exec("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund",
      path.resolve("docs/dist/public/downloads/pageweft.tgz")], { cwd: directory, timeout: 180_000, maxBuffer: 4 * 1024 * 1024 })
    const request = { source: "<h1>Installed documentation example</h1>", css: "h1 { color: navy; }", toc: true }
    await writeFile(path.join(directory, "render.mjs"), integrationCode(request, "node"))
    await exec(process.execPath, ["render.mjs"], { cwd: directory,
      env: { ...process.env, CHROMIUM_EXECUTABLE_PATH: await chromiumExecutable() }, timeout: 30_000 })
    assert.equal((await readFile(path.join(directory, "document.pdf"))).subarray(0, 5).toString(), "%PDF-")
    await writeFile(path.join(directory, "preview.js"), integrationCode(request, "browser"))
    await build({ absWorkingDir: directory, entryPoints: ["preview.js"], outfile: "browser.js",
      bundle: true, format: "esm", platform: "browser", target: "chrome120" })
    await writeFile(path.join(directory, "index.html"), '<!doctype html><div id="preview"></div><script type="module" src="./browser.js"></script>')
    site = await serveDirectory(directory)
    const page = await browser.newPage()
    await page.goto(site.url)
    await page.waitForFunction(() => document.querySelector<HTMLIFrameElement>("#preview iframe")?.contentDocument?.querySelector(".h2p-page"))
    assert.match(await page.$eval("#preview iframe", (node) =>
      (node as HTMLIFrameElement).contentDocument!.body.textContent), /Installed documentation example/)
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
