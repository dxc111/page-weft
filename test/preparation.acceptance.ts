import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { createServer } from "node:http"
import { after, before, describe, it } from "node:test"
import puppeteer, { type Browser } from "puppeteer-core"
import { nodeLibrary } from "./support/library.js"
import { chromiumExecutable } from "./support/chromium.js"
import type { FailureDecision, RenderOptions } from "../src/index.js"

describe("stable preparation across adapters", () => {
  let browser: Browser
  let bundle: string
  const server = createServer((_request, response) => response.end("<!doctype html><main></main>"))
  let origin: string
  before(async () => {
    bundle = await readFile("dist/index.js", "utf8")
    browser = await puppeteer.launch({ executablePath: await chromiumExecutable(), headless: true })
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
    origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  })
  after(async () => { await browser?.close(); server.close() })

  const run = async (mode: string, html: string, css: string, viewport?: { width: number; height: number }, actions?: FailureDecision[], resourceMode: "warn" | "error" = "warn") => {
    if (mode === "node") {
      const { renderPdf } = await nodeLibrary()
      let call = 0
      const result = await renderPdf({ html, css, outline: true, resourceMode }, { executablePath: await chromiumExecutable(),
        scripts: { enabled: true, ...(viewport ? { viewport } : {}) },
        ...(actions ? { failurePolicy: () => actions[call++]! } : {}) })
      return result.report
    }
    const page = await browser.newPage()
    try {
      await page.goto(origin)
      await page.addScriptTag({ content: "window.__name = value => value" })
      return await page.evaluate(async ({ bundle, html, css, viewport, actions, resourceMode }) => {
        const url = URL.createObjectURL(new Blob([bundle], { type: "text/javascript" }))
        const { PaginatedView } = await import(url) as typeof import("../src/index.js")
        const view = new PaginatedView(document.querySelector("main")!)
        let call = 0
        const options: RenderOptions = { scripts: { enabled: true, ...(viewport ? { viewport } : {}) },
          ...(actions ? { failurePolicy: () => actions[call++]! } : {}) }
        try { return (await view.render({ source: html, css, outline: true, resourceMode }, options)).report }
        finally { view.destroy(); URL.revokeObjectURL(url) }
      }, { bundle, html, css, viewport, actions, resourceMode })
    } finally { await page.close() }
  }

  for (const mode of ["browser", "node"]) {
    it(`${mode} retains extensions when source scripts append style text`, async () => {
      for (const [initial, appended] of [
        ['@page{size:A5}', 'h1{color:red}'],
        ['', 'h1{color:red}'],
        ['@page{size:A4}', '@page:first,:blank{size:A5}']
      ]) {
        const html = `<style id="rules">${initial}@footnote{border-top:7px solid blue}.note{float:footnote}</style><h1>APPEND</h1><p>Body<span class="note">Note</span></p><script>document.querySelector("#rules").textContent += ${JSON.stringify(appended)}</script>`
        const report = await run(mode, html, initial ? '' : '@page{size:A5}')
        assert.equal(report.diagnostics.pageGeometry.pages![0]!.width, 148)
        assert.equal(report.diagnostics.footnotes.placed, 1)
        assert.equal(report.diagnostics.footnotes.areaStyle?.borderTopWidth, '7px')
      }
    })

    it(`${mode} preserves native page selectors and surviving rule identities`, async () => {
      const html = `<style id="rules">@page invoice{size:A4}@page:first{@footnote{border-top:2px solid red}}@page:first{@footnote{border-top:7px solid blue}}body{page:invoice}.note{float:footnote}@supports selector([data-label="{"]){h2{display:none}}</style><h1>NATIVE</h1><h2>HIDDEN</h2><p>Body<span class="note">Note</span></p><script>
        const sheet = document.querySelector('#rules').sheet;
        const rules = [...sheet.cssRules];
        rules.find(rule => rule.selectorText === 'invoice').style.size = 'A5';
        const first = rules.findIndex(rule => rule.type === CSSRule.PAGE_RULE && rule.selectorText === ':first');
        sheet.deleteRule(first);
        sheet.cssRules[first].selectorText = 'invoice';
        document.adoptedStyleSheets[0].cssRules[0].style.marginTop = '19mm';
      </script>`
      const report = await run(mode, html, '@page invoice{margin:12mm}')
      assert.deepEqual(report.outline?.map(item => item.title), ['NATIVE'])
      assert.equal(report.diagnostics.pageGeometry.pages![0]!.width, 148)
      assert.ok(Math.abs(report.diagnostics.pageGeometry.pages![0]!.margins.top - 19) < 0.01)
      assert.equal(report.diagnostics.footnotes.areaStyle?.borderTopWidth, '7px')
    })

    it(`${mode} retains page and footnote extensions and inactive adopted media`, async () => {
      const html = '<h1>EXTENSIONS</h1><p>Body<span class="note">FOOTNOTE</span></p><style id="changed">h1{color:red}</style><script>document.querySelector("#changed").textContent="@page:first,:blank{margin-top:18mm}";const inactive=new CSSStyleSheet({media:"not all"});inactive.replaceSync("h1{display:none}");document.adoptedStyleSheets.push(inactive)</script>'
      const report = await run(mode, html, '@page{size:A4;margin:12mm}@page:first,:blank{size:A5;@footnote{border-top:3px solid red}}.note{float:footnote;footnote-policy:line}')
      assert.equal(report.outline?.[0]?.title, "EXTENSIONS")
      assert.equal(report.diagnostics.pageGeometry.pages?.[0]?.width, 148)
      assert.equal(report.diagnostics.footnotes.placed, 1)
      assert.ok(Math.abs(report.diagnostics.pageGeometry.pages![0]!.margins.top - 18) < 0.01)
    })

    it(`${mode} retains import diagnostics only while the request sheet retains the import marker`, async () => {
      const css = '@import "https://example.invalid/unsupported.css";@page{size:A5}'
      const warned = await run(mode, '<h1>IMPORT</h1>', css)
      assert.ok(warned.warnings.some(warning => warning.includes('@import')))
      await assert.rejects(run(mode, '<h1>IMPORT</h1>', css, undefined, undefined, 'error'), /@import/)
      const cleared = await run(mode, '<h1>CLEARED</h1><script>document.adoptedStyleSheets[0].replaceSync("")</script>', css, undefined, undefined, 'error')
      assert.ok(!cleared.warnings.some(warning => warning.includes('@import')))
    })

    it(`${mode} preserves styles after a recoverable canvas capture failure`, async () => {
      const html = '<h1>CANVAS</h1><canvas></canvas><script>document.querySelector("canvas").toDataURL=()=>{throw new Error("unavailable pixels")}</script>'
      const report = await run(mode, html, '@page{size:A5;margin:12mm}', undefined, [{ action: "continue" }])
      assert.equal(report.diagnostics.pageGeometry.pages?.[0]?.width, 148)
      assert.equal(report.diagnostics.preparation?.failures.length, 1)
    })

    it(`${mode} preserves the final event order of fallback styles`, async () => {
      const html = '<h1 id="a">A</h1><h1 id="b">B</h1><script>for(const id of ["a","b","a"])document.getElementById(id).dispatchEvent(new Event("error"))</script>'
      const report = await run(mode, html, '', undefined, [{ action: "keep" },
        { action: "replace", fragment: { html: "<h1>B</h1>", css: "h1{display:none}" } },
        { action: "replace", fragment: { html: "<h1>A</h1>", css: "h1{display:block}" } }])
      assert.deepEqual(report.outline?.map(item => item.title), ["A", "B"])
    })

    for (const viewport of [undefined, { width: 1024, height: 768 }]) {
      it(`${mode} prepares once with viewport and final request CSSOM`, async () => {
        const html = `<html><head><script>window.headValue = getComputedStyle(document.documentElement).getPropertyValue('--probe').trim();window.runs=(window.runs||0)+1</script></head><body><style>:root{--probe:body}</style><h1 id="title"></h1><p class="break">Tail</p><script>
          document.querySelector('h1').textContent = innerWidth+'x'+innerHeight+':'+headValue+':'+getComputedStyle(document.documentElement).getPropertyValue('--probe').trim()+':'+runs;
          const sheet = document.adoptedStyleSheets[0];
          for(let i=sheet.cssRules.length-1;i>=0;i--){const rule=sheet.cssRules[i];if(rule.type===CSSRule.PAGE_RULE)rule.style.size='A5';if(rule.selectorText==='.break')sheet.deleteRule(i)}
        </script></body></html>`
        const report = await run(mode, html, '@page{size:A4;margin:12mm}:root{--probe:request}h1{font-size:16px}.break{break-before:page}', viewport)
        assert.equal(report.pageCount, 1)
        assert.equal(report.outline?.[0]?.title, `${viewport?.width ?? 800}x${viewport?.height ?? 600}:request:request:1`)
        assert.equal(report.diagnostics.pageGeometry.pages?.[0]?.width, 148)
        assert.deepEqual(report.diagnostics.preparation?.failures, [])
      })
    }

    it(`${mode} applies only the final decision while retaining every failure`, async () => {
      const html = '<h1 id="a">A</h1><h1 id="b">B</h1><h1 id="c">C</h1><h1 id="d">D</h1><script>for(const node of document.querySelectorAll("h1")){node.dispatchEvent(new Event("error"));node.dispatchEvent(new Event("error"))}</script>'
      const replace = (title: string): FailureDecision => ({ action: "replace", fragment: { html: `<h1>${title}</h1>`, css: `h1{--fallback:${title}}` } })
      const report = await run(mode, html, "", undefined, [{ action: "skip" }, { action: "skip" }, replace("OLD"), replace("FINAL"),
        { action: "skip" }, { action: "keep" }, replace("REMOVED"), { action: "skip" }])
      assert.deepEqual(report.outline?.map(item => item.title), ["FINAL", "C"])
      assert.equal(report.diagnostics.preparation?.failures.length, 8)
    })

    it(`${mode} does not recycle removed node identities or restore removed request CSS`, async () => {
      const html = '<h1 id="removed">OLD</h1><script>const old=document.querySelector("h1");old.dispatchEvent(new Event("error"));old.remove();const next=document.createElement("h1");next.textContent="NEW";document.body.append(next);next.dispatchEvent(new Event("error"));document.adoptedStyleSheets=[]</script>'
      const report = await run(mode, html, "@page{size:A5}h1{break-before:page}", undefined,
        [{ action: "keep" }, { action: "replace", fragment: { html: "<h1>REPLACED</h1>" } }])
      assert.deepEqual(report.outline?.map(item => item.title), ["REPLACED"])
      const failures = report.diagnostics.preparation!.failures
      assert.notEqual(failures[0]!.sourceRef, failures[1]!.sourceRef)
      assert.equal(report.diagnostics.pageGeometry.pages?.[0]?.width, 210)
    })

    it(`${mode} rejects missing targets and conflicting parent/child changes`, async () => {
      await assert.rejects(run(mode, '<div id="parent"><h1>CHILD</h1></div><script>for(const node of document.querySelectorAll("#parent,h1"))node.dispatchEvent(new Event("error"))</script>', '', undefined,
        [{ action: "skip" }, { action: "skip" }]), /结构决定冲突/)
      await assert.rejects(run(mode, '<h1>MISSING</h1><script>const node=document.querySelector("h1");node.dispatchEvent(new Event("error"));node.remove()</script>', '', undefined,
        [{ action: "skip" }]), /找不到失败节点/)
    })
  }
})
