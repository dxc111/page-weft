import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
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
  let packageRoot = ""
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
    await execFileAsync("tar", ["-xzf", archive, "-C", directory])
    await symlink(path.join(projectDirectory, "node_modules"), path.join(directory, "node_modules"), "dir")
    packageRoot = path.join(directory, "package")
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
      "dist/public/app.js",
      "dist/public/index.html",
      "dist/public/render.js"
    ]) {
      assert.ok(files.includes(required), `tarball 缺少 ${required}`)
    }
    assert.equal(files.some((file) => /^(src|test|scripts|stories)\//.test(file)), false)
  })

  it("imports browser and Node interfaces from the extracted tarball", async () => {
    const browserLibrary = await import(pathToFileURL(path.join(packageRoot, "dist/index.js")).href) as Record<string, unknown>
    const nodeLibrary = await import(pathToFileURL(path.join(packageRoot, "dist/node.js")).href) as Record<string, unknown>
    assert.equal(typeof browserLibrary.PaginatedView, "function")
    assert.equal("BrowserView" in browserLibrary, false)
    assert.equal(typeof nodeLibrary.renderPdf, "function")
    assert.equal(typeof browserLibrary.TocError, "function")
    assert.equal(typeof nodeLibrary.TocError, "function")
    assert.equal("startStudioServer" in nodeLibrary, false)
  })

  it("runs the packed CLI outside the project and emits a PDF", async () => {
    const input = path.join(directory, "article.html")
    const output = path.join(directory, "article.pdf")
    const reportPath = path.join(directory, "report.json")
    await writeFile(input, "<!doctype html><h1>packed CLI</h1><p>direct headless export</p>")
    const { stderr } = await execFileAsync(process.execPath, [
      path.join(packageRoot, "dist/cli.js"),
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
