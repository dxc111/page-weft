import assert from "node:assert/strict"
import { mkdtemp, mkdir, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { it } from "node:test"
import puppeteer from "puppeteer-core"
import { runtimeVitePlugin } from "../build/browser-runtime.js"
import { chromiumExecutable } from "./support/chromium.js"
import { createServer, type ViteDevServer } from "vite"

for (const [placeholder, entry] of [["runtime-source", "browser-runtime"], ["preparation-runtime-source", "preparation-runtime"]]) {
  it(`reloads the preview when a transitive ${entry} source changes`, async () => {
    const directory = await realpath(await mkdtemp(path.join(tmpdir(), "pageweft-hmr-")))
    const browser = await puppeteer.launch({ executablePath: await chromiumExecutable(), headless: true })
    let server: ViteDevServer | undefined
    try {
      const source = path.join(directory, "src/browser")
      await mkdir(source, { recursive: true })
      await writeFile(path.join(directory, "package.json"), '{"type":"module"}')
      await writeFile(path.join(source, `${placeholder}.ts`), 'export default ""')
      await writeFile(path.join(source, `${entry}.ts`), 'export { marker } from "./theme"')
      await writeFile(path.join(source, "theme.ts"), 'export const marker = "BEFORE"')
      await writeFile(path.join(directory, "index.html"), '<!doctype html><script type="module" src="/entry.ts"></script>')
      await writeFile(path.join(directory, "entry.ts"), `
        import runtime from '/src/browser/${placeholder}.ts'
        document.title = runtime.includes('AFTER') ? 'AFTER' : 'BEFORE'
      `)
      server = await createServer({ root: directory, configFile: false, publicDir: false,
        plugins: [runtimeVitePlugin(directory)], server: { host: "127.0.0.1", port: 0 }, logLevel: "error" })
      await server.listen()
      const address = server.httpServer?.address()
      assert.ok(address && typeof address !== "string")
      const page = await browser.newPage()
      await page.goto(`http://127.0.0.1:${address.port}`, { waitUntil: "networkidle0" })
      assert.equal(await page.title(), "BEFORE")
      await writeFile(path.join(source, "theme.ts"), 'export const marker = "AFTER"')
      await page.waitForFunction(() => document.title === "AFTER", { timeout: 10_000 })
      assert.equal(await page.title(), "AFTER")
    } finally {
      await browser.close()
      await server?.close()
      await rm(directory, { recursive: true, force: true })
    }
  })
}
