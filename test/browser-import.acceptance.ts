import assert from "node:assert/strict"
import { createServer } from "node:http"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { after, before, describe, it } from "node:test"
import puppeteer, { type Browser } from "puppeteer-core"
import { chromiumExecutable } from "./support/chromium.js"

const projectDirectory = process.cwd()
const contentTypes: Readonly<Record<string, string>> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8"
}

describe("browser package import", () => {
  let browser: Browser
  let url = ""
  const server = createServer(async (request, response) => {
    try {
      const pathname = new URL(request.url ?? "/", "http://localhost").pathname
      const relativePath = pathname === "/" ? "test/fixtures/browser-import.html" : pathname.slice(1)
      if (!["test/fixtures/browser-import.html", "test/fixtures/browser-import.css", "dist/index.js"].includes(relativePath)) {
        response.writeHead(404).end()
        return
      }
      response.writeHead(200, { "content-type": contentTypes[path.extname(relativePath)] ?? "text/plain" })
      response.end(await readFile(path.join(projectDirectory, relativePath)))
    } catch (error) {
      response.writeHead(500).end(error instanceof Error ? error.message : String(error))
    }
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

  it("renders the public request contract into an isolated browser view", async () => {
    const page = await browser.newPage()
    try {
      await page.goto(url, { waitUntil: "networkidle0" })
      await page.waitForFunction(() => document.documentElement.dataset.status === "ready", { timeout: 10_000 })
      const result = await page.evaluate(() => (globalThis as typeof globalThis & {
        __HTML2PDF_ACCEPTANCE__: {
          pageCount: number
          pages: number
          title: string
          frameHeight: number
          headingColor: string
          canvasColor: string
          firstPadding: number
          secondPadding: number
          coverInsets: ReadonlyArray<number>
        }
      }).__HTML2PDF_ACCEPTANCE__)
      assert.ok(result.pageCount >= 2)
      assert.equal(result.pages, result.pageCount)
      assert.equal(result.title, "HTML 分页视图")
      assert.ok(result.frameHeight > 1_000)
      assert.equal(result.headingColor, "rgb(36, 87, 166)")
      assert.equal(result.canvasColor, "rgb(237, 240, 244)")
      assert.equal(result.firstPadding, 0)
      assert.ok(result.secondPadding > 60 && result.secondPadding < 61)
      assert.deepEqual(result.coverInsets.map(Math.round), [0, 0, 0, 0])
    } finally {
      await page.close()
    }
  })
})
