import { nodeLibrary } from "./support/library.js"
import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { describe, it } from "node:test"
import { promisify } from "node:util"
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFString } from "pdf-lib"
import { chromiumExecutable } from "./support/chromium.js"
import { flattenToc } from "../src/toc.js"

const execFileAsync = promisify(execFile)
const html = `<div class="cover">封面</div><nav role="doc-toc"><p>作者目录</p><ol>
  <li><a href="#中文.一">第一章</a><ol><li><a href="#child">子节</a></li></ol></li>
  <li><a href="#two">第二章</a></li></ol></nav>
  <section><h1 id="中文.一">正文第一章</h1><h2 id="child">子节标题</h2><p>文字内容</p></section>
  <section><h1 id="two">正文第二章</h1><p>最后内容</p></section>`
const css = "@page{size:A5;margin:12mm}@page:first{margin:0}body{font:14px/1.5 sans-serif}.cover,section{break-after:page}h1{margin-top:0}"

const readOutline = (pdf: PDFDocument) => {
  const root = pdf.catalog.lookupMaybe(PDFName.of("Outlines"), PDFDict)
  assert.ok(root, "PDF must contain an outline tree")
  const result: Array<{ title: string; depth: number; page: number; x: number; y: number }> = []
  const visit = (parent: PDFDict, depth: number) => {
    let node = parent.lookupMaybe(PDFName.of("First"), PDFDict)
    while (node) {
      const title = node.lookup(PDFName.of("Title"), PDFHexString).decodeText()
      const destination = node.lookup(PDFName.of("Dest"), PDFArray)
      const page = pdf.getPages().findIndex((page) => page.ref.toString() === destination.get(0).toString()) + 1
      result.push({ title, depth, page, x: destination.lookup(2, PDFNumber).asNumber(), y: destination.lookup(3, PDFNumber).asNumber() })
      visit(node, depth + 1)
      node = node.lookupMaybe(PDFName.of("Next"), PDFDict)
    }
  }
  visit(root, 1)
  return result
}

describe("TOC PDF and CLI acceptance", () => {
  it("preserves the public TocError type and code across the browser boundary", async () => {
    const { renderPdf, exampleRequest, TocError } = await nodeLibrary()
    await assert.rejects(renderPdf({ ...exampleRequest, html: "<h1>A</h1>", toc: { maxPasses: 1 } }, {
      executablePath: await chromiumExecutable()
    }), (error) => error instanceof TocError && error.code === "TOC_NOT_CONVERGED")
  })

  it("writes matching outline hierarchy, physical destinations and PDF internal links", async () => {
    const { renderPdf, exampleRequest } = await nodeLibrary()
    const output = await renderPdf({ ...exampleRequest, html, css, toc: true }, { executablePath: await chromiumExecutable() })
    const pdf = await PDFDocument.load(output.bytes)
    const outline = readOutline(pdf)
    const entries = flattenToc(output.report.toc!.entries)
    assert.equal(pdf.getPageCount(), output.report.pageCount)
    assert.deepEqual(outline.map(({ title, page, depth }) => ({ title, page, depth })), [
      { title: "第一章", page: 3, depth: 1 }, { title: "子节", page: 3, depth: 2 }, { title: "第二章", page: 4, depth: 1 }
    ])
    assert.deepEqual(outline.map(({ page }) => page), entries.map(({ page }) => page))
    for (const item of outline) {
      assert.ok(Math.abs(item.x - 12 * 72 / 25.4) < 1)
      assert.ok(item.y > 0 && item.y <= pdf.getPage(item.page - 1).getHeight())
    }
    // Chromium's actual link annotations must resolve independently of the added outline.
    const destinations = pdf.catalog.lookup(PDFName.of("Dests"), PDFDict)
    const links = pdf.getPage(1).node.lookup(PDFName.of("Annots"), PDFArray)
    const linkedPages: number[] = []
    for (let index = 0; index < links.size(); index++) {
      const annotation = links.lookup(index, PDFDict)
      const destination = annotation.get(PDFName.of("Dest"))
      if (!destination) continue
      const name = destination instanceof PDFName ? destination.decodeText()
        : destination instanceof PDFString ? destination.decodeText() : ""
      const target = destinations.lookup(PDFName.of(name), PDFArray)
      linkedPages.push(pdf.getPages().findIndex((page) => page.ref.toString() === target.get(0).toString()) + 1)
    }
    assert.ok(linkedPages.includes(3) && linkedPages.includes(4))
  })

  it("exposes the same report and outline through --toc", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "pageweft-toc-cli-"))
    try {
      const input = path.join(directory, "source.html")
      const output = path.join(directory, "output.pdf")
      const reportPath = path.join(directory, "report.json")
      await writeFile(input, `<style>${css}</style>${html}`)
      await execFileAsync(process.execPath, ["dist/cli.js", input, "--toc", "--output", output, "--report", reportPath,
        "--executable-path", await chromiumExecutable()])
      const report = JSON.parse(await readFile(reportPath, "utf8"))
      const pdf = await PDFDocument.load(await readFile(output))
      const outline = readOutline(pdf)
      assert.equal(report.toc.entries[0].title, "第一章")
      assert.equal(outline.length, 3)
      assert.deepEqual(outline.map(({ page }) => page), [3, 3, 4], "embedded HTML styles must survive every pass")
      assert.equal(outline[0]!.page, report.toc.entries[0].page)
      const annotations = pdf.getPage(1).node.lookup(PDFName.of("Annots"), PDFArray)
      assert.ok(annotations.size() >= 3)
      for (let index = 0; index < annotations.size(); index++) {
        assert.ok(annotations.lookup(index, PDFDict).has(PDFName.of("Dest")), "CLI TOC links must stay internal with baseDirectory")
      }
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
})
