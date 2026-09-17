import assert from "node:assert/strict"
import { execFile, spawn } from "node:child_process"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { describe, it } from "node:test"
import { promisify } from "node:util"
import { chromiumExecutable } from "./support/chromium.js"

const execFileAsync = promisify(execFile)
const cliPath = path.resolve("dist/cli.js")

const runCli = (arguments_: ReadonlyArray<string>, cwd: string, input?: string) => new Promise<{
  code: number | null
  stdout: Buffer
  stderr: string
}>((resolve, reject) => {
  const child = spawn(process.execPath, [cliPath, ...arguments_], { cwd, stdio: ["pipe", "pipe", "pipe"] })
  const stdout: Buffer[] = []
  let stderr = ""
  child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk))
  child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf8") })
  child.once("error", reject)
  child.once("exit", (code) => resolve({ code, stdout: Buffer.concat(stdout), stderr }))
  child.stdin.end(input)
})

describe("CLI PDF interface", () => {
  it("renders an HTML file to PDF and writes a JSON report", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "html2pdf-cli-"))
    const input = path.join(directory, "article.html")
    const output = path.join(directory, "article.pdf")
    const report = path.join(directory, "report.json")
    await writeFile(path.join(directory, "asset.svg"), '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24" fill="navy"/></svg>')
    await writeFile(input, '<!doctype html><h1>CLI export</h1><p>standalone headless render</p><img src="./asset.svg" alt="local asset">')
    try {
      const result = await execFileAsync(process.execPath, [
        cliPath,
        input,
        "--output", output,
        "--report", report,
        "--executable-path", await chromiumExecutable()
      ], { cwd: directory, encoding: "utf8" })
      const pdf = await readFile(output)
      const diagnostics = JSON.parse(await readFile(report, "utf8")) as {
        pageCount?: unknown
        warnings?: ReadonlyArray<string>
      }

      assert.equal(pdf.subarray(0, 5).toString(), "%PDF-")
      assert.ok(pdf.byteLength > 1_000)
      assert.equal(diagnostics.pageCount, 1)
      assert.equal(diagnostics.warnings?.some((warning) => warning.includes("图片资源加载失败")), false)
      assert.match(result.stderr, /完成.*1 页/)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it("loads an explicit local Failure Policy module for failed-node fallback", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "html2pdf-cli-policy-"))
    const input = path.join(directory, "broken.html")
    const output = path.join(directory, "broken.pdf")
    const report = path.join(directory, "report.json")
    const config = path.join(directory, "html2pdf.config.mjs")
    await writeFile(input, '<!doctype html><h1>Fallback export</h1><img src="./missing.png" alt="missing">')
    await writeFile(config, `export const failurePolicy = failure => failure.code === "RESOURCE_ERROR"
      ? { action: "replace", fragment: { html: "<p>CLI fallback fragment</p>" } }
      : { action: "abort" }
    `)
    try {
      await execFileAsync(process.execPath, [
        cliPath,
        input,
        "--output", output,
        "--report", report,
        "--scripts",
        "--config", config,
        "--executable-path", await chromiumExecutable()
      ], { cwd: directory, encoding: "utf8" })
      const pdf = await readFile(output)
      const diagnostics = JSON.parse(await readFile(report, "utf8")) as {
        diagnostics?: { preparation?: { failures?: ReadonlyArray<{ code: string; action: string }> } }
      }

      assert.equal(pdf.subarray(0, 5).toString(), "%PDF-")
      assert.deepEqual(diagnostics.diagnostics?.preparation?.failures?.map(({ code, action }) => ({ code, action })), [
        { code: "RESOURCE_ERROR", action: "replace" }
      ])
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it("renders stdin when output and resource base are explicit", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "html2pdf-cli-stdin-"))
    const output = path.join(directory, "stdin.pdf")
    try {
      const result = await runCli([
        "-", "--base-dir", directory, "--output", output,
        "--executable-path", await chromiumExecutable()
      ], directory, "<!doctype html><h1>stdin export</h1>")
      assert.equal(result.code, 0, result.stderr)
      assert.equal((await readFile(output)).subarray(0, 5).toString(), "%PDF-")
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it("refuses overwrite before launching Chromium", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "html2pdf-cli-overwrite-"))
    const input = path.join(directory, "article.html")
    const output = path.join(directory, "article.pdf")
    await writeFile(input, "<!doctype html><p>input</p>")
    await writeFile(output, "existing")
    try {
      const result = await runCli([
        input, "--output", output, "--executable-path", path.join(directory, "missing-chrome")
      ], directory)
      assert.equal(result.code, 1)
      assert.match(result.stderr, /输出文件已存在/)
      assert.equal(await readFile(output, "utf8"), "existing")
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it("uses exit 2 for an aborted source-preparation failure", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "html2pdf-cli-abort-"))
    const input = path.join(directory, "broken.html")
    const output = path.join(directory, "broken.pdf")
    await writeFile(input, "<!doctype html><script>throw new Error('expected source failure')</script>")
    try {
      const result = await runCli([
        input, "--output", output, "--scripts",
        "--executable-path", await chromiumExecutable()
      ], directory)
      assert.equal(result.code, 2, result.stderr)
      assert.match(result.stderr, /expected source failure/)
      await assert.rejects(readFile(output), { code: "ENOENT" })
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it("preserves a report created after the overwrite preflight", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "pageweft-cli-report-race-"))
    const input = path.join(directory, "article.html")
    const report = path.join(directory, "report.json")
    const config = path.join(directory, "policy.mjs")
    try {
      await writeFile(input, "<!doctype html><h1>Export</h1>")
      // Config loads after preflight, modelling another writer during rendering.
      await writeFile(config, `import {writeFile} from 'node:fs/promises'; await writeFile(${JSON.stringify(report)}, 'another writer'); export const failurePolicy = () => ({action:'continue'});`)
      const result = await runCli([input, "--output", path.join(directory, "article.pdf"),
        "--report", report, "--scripts", "--config", config,
        "--executable-path", await chromiumExecutable()], directory)
      assert.notEqual(result.code, 0)
      assert.match(result.stderr, /EEXIST/)
      assert.equal(await readFile(report, "utf8"), "another writer")
    } finally { await rm(directory, { recursive: true, force: true }) }
  })

  it("classifies empty stdin as input failure before launching Chromium", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "pageweft-empty-input-"))
    try {
      const result = await runCli(["-", "--base-dir", directory,
        "--output", path.join(directory, "empty.pdf"), "--executable-path", "/missing/chrome"], directory, "")
      assert.equal(result.code, 1)
      assert.match(result.stderr, /HTML 不能为空/)
    } finally { await rm(directory, { recursive: true, force: true }) }
  })

  it("uses exit 3 when Chromium cannot launch", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "html2pdf-cli-browser-"))
    const input = path.join(directory, "article.html")
    const output = path.join(directory, "article.pdf")
    await writeFile(input, "<!doctype html><p>input</p>")
    try {
      const result = await runCli([
        input, "--output", output, "--executable-path", path.join(directory, "missing-chrome")
      ], directory)
      assert.equal(result.code, 3)
      assert.match(result.stderr, /Chrome|Chromium|不存在/)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it("uses exit 1 when an input file cannot be read", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "html2pdf-cli-input-"))
    try {
      const result = await runCli([path.join(directory, "missing.html")], directory)
      assert.equal(result.code, 1)
      assert.match(result.stderr, /无法读取 HTML/)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
})
