import { nodeLibrary } from "./support/library.js"
import assert from "node:assert/strict"
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { describe, it } from "node:test"
import { chromiumExecutable } from "./support/chromium.js"

describe("Node PDF interface", () => {
  it("validates input before acquiring a browser", async () => {
    const { renderPdf, exampleRequest, InputError } = await nodeLibrary()
    await assert.rejects(renderPdf({ ...exampleRequest, marginMm: -5 }, {
      executablePath: "/missing/chrome"
    }), InputError)
  })
  it("cancels during Chromium launch without running source preparation", async () => {
    const { renderPdf, exampleRequest, RenderAbortedError } = await nodeLibrary()
    const controller = new AbortController()
    const reason = new Error("caller cancelled")
    let policies = 0
    const started = performance.now()
    const pending = renderPdf({ ...exampleRequest, html: '<script>throw new Error("must not run")</script>' }, {
      executablePath: await chromiumExecutable(), signal: controller.signal,
      scripts: { enabled: true }, failurePolicy: () => { policies++; return { action: "continue" } }
    })
    setTimeout(() => controller.abort(reason), 20)
    await assert.rejects(pending, (error) => error instanceof RenderAbortedError && error.cause === reason)
    assert.equal(policies, 0)
    assert.ok(performance.now() - started < 2000, "cancellation waited for a full render")
  })

  it("keeps fallback event handlers inert before pagination", async () => {
    const { renderPdf, exampleRequest } = await nodeLibrary()
    const output = await renderPdf({
      ...exampleRequest, toc: true,
      html: '<h1>Original title</h1><img src="data:image/png;base64,broken">'
    }, {
      executablePath: await chromiumExecutable(),
      scripts: { enabled: true },
      failurePolicy: () => ({ action: "replace", fragment: {
        html: `<img src="data:image/png;base64,broken" onerror="document.querySelector('h1').textContent='Executed fallback'">`
      } })
    })
    assert.equal(output.report.toc?.entries[0]?.title, "Original title")
  })

  it("returns PDF bytes and a report with no deadline and without starting an HTTP server", async () => {
    const library = await nodeLibrary()
    assert.equal(typeof library.renderPdf, "function")
    const output = await library.renderPdf(library.exampleRequest, {
      executablePath: await chromiumExecutable(), timeoutMs: 0
    })

    assert.equal(new TextDecoder().decode(output.bytes.slice(0, 5)), "%PDF-")
    assert.ok(output.bytes.byteLength > 1_000)
    assert.ok(output.report.pageCount >= 1)
    assert.ok(Array.isArray(output.report.warnings))
  })

  it("uses the same script preparation and Failure Policy before headless export", async () => {
    const library = await nodeLibrary()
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
    const output = await library.renderPdf(request, {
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
      const library = await nodeLibrary()
      const output = await library.renderPdf({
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
    const library = await nodeLibrary()
    assert.equal(typeof library.HeadlessRenderTimeoutError, "function")
    await assert.rejects(library.renderPdf(library.exampleRequest, {
      executablePath: await chromiumExecutable(),
      timeoutMs: 10
    }), (error: unknown) => error instanceof Error && error.name === "HeadlessRenderTimeoutError")
  })
})
