import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { after, before, describe, it } from "node:test"
import { promisify } from "node:util"
import { chromiumExecutable } from "./support/chromium.js"

const execFileAsync = promisify(execFile)
const projectDirectory = process.cwd()
type PackagePayload = Readonly<{
  filename: string
  files: ReadonlyArray<{ path: string }>
}>

const lastJsonObject = (output: string) => {
  const objectStart = output.lastIndexOf("\n{")
  const arrayStart = output.lastIndexOf("\n[")
  const start = Math.max(objectStart, arrayStart)
  assert.notEqual(start, -1, "pack 未输出 JSON 清单")
  const parsed = JSON.parse(output.slice(start + 1)) as PackagePayload | ReadonlyArray<PackagePayload>
  const payload = Array.isArray(parsed) ? parsed[0] : parsed as PackagePayload
  assert.ok(payload, "pack JSON 清单为空")
  return payload
}

describe("packed npm artifact", () => {
  let directory = ""
  let payload: PackagePayload

  before(async () => {
    directory = await mkdtemp(path.join(tmpdir(), "html2pdf-package-"))
    const { stdout } = await execFileAsync("npm", [
      "pack",
      "--pack-destination",
      directory,
      "--json"
    ], { cwd: projectDirectory, encoding: "utf8", maxBuffer: 4 * 1024 * 1024 })
    payload = lastJsonObject(stdout)
    const archive = path.isAbsolute(payload.filename) ? payload.filename : path.join(directory, payload.filename)
    await writeFile(path.join(directory, "package.json"), JSON.stringify({ private: true, type: "module" }))
    await execFileAsync("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund", archive], {
      cwd: directory, encoding: "utf8", timeout: 180_000, maxBuffer: 4 * 1024 * 1024
    })
  })

  after(async () => {
    await rm(directory, { recursive: true, force: true })
  })

  it("contains only runtime and documentation files", () => {
    const files = payload.files.map((file) => file.path)
    for (const required of [
      "dist/cli.js",
      "dist/index.js",
      "dist/node.js",
      "dist/pdf.js",
      "dist/pdf.d.ts",
      "dist/public/app.js",
      "dist/public/index.html",
      "dist/public/render.js"
    ]) {
      assert.ok(files.includes(required), `tarball 缺少 ${required}`)
    }
    assert.equal(files.some((file) => /^(src|test|scripts|stories)\//.test(file)), false)
  })

  it("resolves public exports and declarations in an independently installed consumer", async () => {
    await writeFile(path.join(directory, "consumer.mjs"), `
      import assert from 'node:assert/strict'
      import * as root from 'pageweft'
      import * as browser from 'pageweft/browser'
      import * as node from 'pageweft/node'
      import { completePdf } from 'pageweft/pdf'
      assert.equal(root.PaginatedView, browser.PaginatedView)
      assert.equal(typeof node.renderPdf, 'function')
      assert.equal(typeof completePdf, 'function')
      assert.equal(typeof browser.TocError, 'function')
      assert.equal(typeof node.RenderAbortedError, 'function')
      assert.equal('BrowserView' in root, false)
      assert.equal('startStudioServer' in node, false)
      await assert.rejects(node.renderPdf({ html: 'a', marginMm: -1 }), node.InputError)
    `)
    await execFileAsync(process.execPath, ["consumer.mjs"], { cwd: directory })
    await writeFile(path.join(directory, "consumer.mts"), `
      import { PaginatedView, type PaginationReport } from 'pageweft/browser'
      import { renderPdf, type RenderInput } from 'pageweft/node'
      import { completePdf, type PageLabel } from 'pageweft/pdf'
      declare const view: PaginatedView
      const input: RenderInput = { html: '<p>hello</p>' }
      const preview = await view.render({ source: input.html }, { timeoutMs: 1000 })
      const pdf = await renderPdf(input)
      const reports: PaginationReport[] = [preview.report, pdf.report]
      const labels: ReadonlyArray<PageLabel> | undefined = preview.printDocument.pageLabels
      await completePdf(pdf.bytes, preview.printDocument)
      const overflow: number = reports[0]!.diagnostics.pageOverflow.count
      const operations: number = reports[1]!.diagnostics.performance.operations
      await view.render({ source: input.html, scripts: { enabled: false } })
      // @ts-expect-error Unsupported formats must fail at the public type seam.
      await renderPdf({ html: 'a', format: 'Wrong' })
    `)
    await execFileAsync(process.execPath, [path.join(projectDirectory, "node_modules/typescript/bin/tsc"),
      "--noEmit", "--strict", "--exactOptionalPropertyTypes", "--skipLibCheck",
      "--target", "ES2022", "--module", "NodeNext", "--moduleResolution", "NodeNext", "consumer.mts"
    ], { cwd: directory })
  })

  it("runs the packed CLI outside the project and emits a PDF", async () => {
    const input = path.join(directory, "article.html")
    const output = path.join(directory, "article.pdf")
    const reportPath = path.join(directory, "report.json")
    await writeFile(input, "<!doctype html><h1>packed CLI</h1><p>direct headless export</p>")
    const { stderr } = await execFileAsync(path.join(directory, "node_modules/.bin/pageweft"), [
      input,
      "--output", output,
      "--toc", "--report", reportPath,
      "--executable-path", await chromiumExecutable()
    ], { cwd: directory, encoding: "utf8" })
    const bytes = await readFile(output)
    assert.equal(bytes.subarray(0, 5).toString(), "%PDF-")
    assert.match(stderr, /完成.*2 页/)
    const report = JSON.parse(await readFile(reportPath, "utf8"))
    assert.equal(report.toc.entries[0].title, "packed CLI")
    assert.equal(report.toc.entries[0].page, 2)
  })
})
