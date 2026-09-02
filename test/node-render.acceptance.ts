import assert from "node:assert/strict"
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { describe, it } from "node:test"
import { chromiumExecutable } from "./support/chromium.js"

type NodeLibrary = Readonly<{
  exampleRequest: Readonly<Record<string, unknown>>
  renderPdf?: (
    request: Readonly<Record<string, unknown>>,
    options: Readonly<{
      executablePath: string
      baseDirectory?: string
      timeoutMs?: number
      scripts?: Readonly<{ enabled: boolean; ready: "load" | "signal"; timeoutMs: number }>
      failurePolicy?: (failure: { code: string }) => Readonly<{ action: "continue" | "abort" }>
    }>
  ) => Promise<Readonly<{
    bytes: Uint8Array
    report: Readonly<{ pageCount: number; warnings: ReadonlyArray<string> }>
  }>>
  HeadlessRenderTimeoutError?: typeof Error
}>

describe("Node PDF interface", () => {
  it("returns PDF bytes and a pagination report without starting an HTTP server", async () => {
    const library = await import("../dist/node.js") as unknown as NodeLibrary
    assert.equal(typeof library.renderPdf, "function")
    const output = await library.renderPdf!(library.exampleRequest, {
      executablePath: await chromiumExecutable()
    })

    assert.equal(new TextDecoder().decode(output.bytes.slice(0, 5)), "%PDF-")
    assert.ok(output.bytes.byteLength > 1_000)
    assert.ok(output.report.pageCount >= 1)
    assert.ok(Array.isArray(output.report.warnings))
  })

  it("uses the same script preparation and Failure Policy before headless export", async () => {
    const library = await import("../dist/node.js") as unknown as NodeLibrary
    assert.equal(typeof library.renderPdf, "function")
    const request = {
      ...library.exampleRequest,
      html: `<article id="content"><h1>Prepared in headless</h1><script>
        for (let index = 0; index < 180; index += 1) {
          const paragraph = document.createElement("p")
          paragraph.textContent = "Generated paragraph " + index
          document.querySelector("#content").append(paragraph)
        }
        throw new Error("headless source boom")
      </script></article>`
    }
    const output = await library.renderPdf!(request, {
      executablePath: await chromiumExecutable(),
      scripts: { enabled: true, ready: "load", timeoutMs: 3_000 },
      failurePolicy: (failure) => failure.code === "SCRIPT_ERROR" ? { action: "continue" } : { action: "abort" }
    })
    const diagnostics = output.report as typeof output.report & {
      diagnostics: { preparation: { failures: ReadonlyArray<{ code: string; action: string }> } }
    }

    assert.ok(output.report.pageCount >= 2)
    assert.deepEqual(diagnostics.diagnostics.preparation.failures.map(({ code, action }) => ({ code, action })), [
      { code: "SCRIPT_ERROR", action: "continue" }
    ])
  })

  it("does not let a local-resource symlink escape baseDirectory", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "html2pdf-resource-root-"))
    const baseDirectory = path.join(directory, "document")
    const outside = path.join(directory, "outside.svg")
    await mkdir(baseDirectory)
    await writeFile(outside, '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>')
    await symlink(outside, path.join(baseDirectory, "escape.svg"))
    try {
      const library = await import("../dist/node.js") as unknown as NodeLibrary
      const output = await library.renderPdf!({
        ...library.exampleRequest,
        html: '<img src="./escape.svg" alt="must stay blocked">'
      }, {
        executablePath: await chromiumExecutable(),
        baseDirectory
      })
      assert.ok(output.report.warnings.some((warning) => warning.includes("图片资源加载失败")))
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it("enforces timeoutMs across the whole headless task", async () => {
    const library = await import("../dist/node.js") as unknown as NodeLibrary
    assert.equal(typeof library.HeadlessRenderTimeoutError, "function")
    await assert.rejects(library.renderPdf!(library.exampleRequest, {
      executablePath: await chromiumExecutable(),
      timeoutMs: 10
    }), (error: unknown) => error instanceof Error && error.name === "HeadlessRenderTimeoutError")
  })
})
