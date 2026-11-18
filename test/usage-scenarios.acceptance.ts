import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { after, before, describe, it } from 'node:test'
import puppeteer, { type Browser, type Page } from 'puppeteer-core'
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFString } from 'pdf-lib'
import type { PaginatedView, PrintDocument, PaginationReport, RenderEvent } from '../src/index.js'
import { chromiumExecutable } from './support/chromium.js'
import { nodeLibrary } from './support/library.js'
import { usageScenarios } from './scenarios/documents.js'

const exec = promisify(execFile)
type Scenario = typeof usageScenarios[number]
describe('real usage scenarios', () => {
  let browser: Browser, page: Page, directory: string
  before(async () => {
    directory = process.env.PAGEWEFT_SCENARIO_OUTPUT ?? await mkdtemp(path.join(tmpdir(), 'pageweft-usage-'))
    await mkdir(directory, { recursive: true })
    browser = await puppeteer.launch({ executablePath: await chromiumExecutable(), headless: true })
    page = await browser.newPage()
    await page.setViewport({ width: 1280, height: 900 })
    const bundle = await readFile('dist/index.js', 'utf8')
    await page.setRequestInterception(true)
    page.on('request', request => request.respond(request.url().endsWith('browser.js')
      ? { contentType: 'text/javascript', body: bundle } : { contentType: 'text/html', body: '<!doctype html><div id="preview"></div>' }))
    await page.goto('http://localhost/usage')
    await writeFile(path.join(directory, 'environment.json'), JSON.stringify({ browser: await browser.version(), node: process.version }, null, 2))
  })
  after(async () => { await browser?.close(); if (!process.env.PAGEWEFT_SCENARIO_OUTPUT && directory) await rm(directory, { recursive: true, force: true }) })
  const preview = async (scenario: Scenario, id = scenario.id) => {
    const result = await page.evaluate(async ({ request, options }) => {
      const entry = '/browser.js'
      const { PaginatedView } = await import(entry) as typeof import('../src/index.js')
      const view = new PaginatedView(document.querySelector('#preview')!)
      ;(window as typeof window & { usageView: PaginatedView }).usageView = view
      const rendered = await view.render(request, options)
      const doc = rendered.frame.contentDocument!
      const image = doc.querySelector<HTMLImageElement>('img[src^="data:image/png"]'), chartPixels: number[][] = []
      if (image) { await image.decode(); const canvas = doc.createElement('canvas'); canvas.width = 320; canvas.height = 120
        const context = canvas.getContext('2d')!; context.drawImage(image, 0, 0)
        for (const [x, y] of [[40, 100], [40, 60], [140, 60], [240, 20]]) chartPixels.push([...context.getImageData(x!, y!, 1, 1).data]) }
      return { snapshot: rendered.printDocument, report: rendered.report, text: rendered.pages.map(p => p.textContent).join('\n'), chartPixels,
        controls: [...doc.querySelectorAll('input')].map(input => input.value), rasterImages: doc.querySelectorAll('img[src^="data:image/png"]').length,
        actualTargets: rendered.printDocument.targets.map(target => { const node = doc.getElementById(target.id)!.getBoundingClientRect()
          const sheet = rendered.pages[target.page - 1]!.getBoundingClientRect()
          return { x: (node.left - sheet.left) * 25.4 / 96, y: (node.top - sheet.top) * 25.4 / 96 } }) }
    }, scenario)
    try {
      await page.screenshot({ path: path.join(directory, `${id}-preview.png`), fullPage: true })
      await writeFile(path.join(directory, `${id}-snapshot.json`), JSON.stringify(result.snapshot, null, 2))
      await writeFile(path.join(directory, `${id}-preview-report.json`), JSON.stringify(result.report, null, 2))
      for (const [index, target] of result.snapshot.targets.entries()) {
        assert.ok(Math.abs(target.xMm - result.actualTargets[index]!.x) < .1)
        assert.ok(Math.abs(target.yMm - result.actualTargets[index]!.y) < .1)
      }
      return result
    } finally { await page.evaluate(() => (window as typeof window & { usageView: PaginatedView }).usageView.destroy()) }
  }
  const inspectPdf = async (id: string, bytes: Uint8Array, report: PaginationReport, snapshot?: PrintDocument) => {
    await writeFile(path.join(directory, `${id}.pdf`), bytes)
    await writeFile(path.join(directory, `${id}-report.json`), JSON.stringify(report, null, 2))
    const pdf = await PDFDocument.load(bytes)
    assert.equal(pdf.getPageCount(), report.pageCount)
    assert.equal(report.diagnostics.pageOverflow.count, 0)
    for (const [index, sheet] of pdf.getPages().entries()) {
      const geometry = report.diagnostics.pageGeometry.pages![index]!
      assert.ok(Math.abs(sheet.getWidth() * 25.4 / 72 - geometry.width) < .5)
      assert.ok(Math.abs(sheet.getHeight() * 25.4 / 72 - geometry.height) < .5)
    }
    if (report.pageLabels) {
      const labels = pdf.catalog.lookup(PDFName.of('PageLabels'), PDFDict).lookup(PDFName.of('Nums'), PDFArray)
      assert.equal(labels.size(), report.pageCount * 2)
      assert.deepEqual(report.pageLabels.map((_, i) => labels.lookup(i * 2 + 1, PDFDict).lookup(PDFName.of('P'), PDFHexString).decodeText()),
        report.pageLabels.map(label => label.label))
    }
    if (report.toc) {
      const destinations = pdf.catalog.lookup(PDFName.of('Dests'), PDFDict), linkedPages: number[] = []
      for (const sheet of pdf.getPages()) {
        const links = sheet.node.lookupMaybe(PDFName.of('Annots'), PDFArray)
        for (let i = 0; i < (links?.size() ?? 0); i++) {
          const destination = links!.lookup(i, PDFDict).get(PDFName.of('Dest'))
          if (!(destination instanceof PDFName || destination instanceof PDFString)) continue
          const dest = destinations.lookup(PDFName.of(destination.decodeText()), PDFArray)
          linkedPages.push(pdf.getPages().findIndex(p => p.ref.toString() === dest.get(0)!.toString()) + 1)
        }
      }
      for (const entry of report.toc.entries) assert.ok(linkedPages.includes(entry.page), `TOC link to page ${entry.page}`)
    }
    if (snapshot) {
      const expected = snapshot.outline.flatMap(function flatten(e): typeof snapshot.outline[number][] { return [e, ...e.children.flatMap(flatten)] })
      const outlines: PDFDict[] = []
      const visit = (parent: PDFDict) => { let node = parent.lookupMaybe(PDFName.of('First'), PDFDict)
        while (node) { outlines.push(node); visit(node); node = node.lookupMaybe(PDFName.of('Next'), PDFDict) } }
      visit(pdf.catalog.lookup(PDFName.of('Outlines'), PDFDict))
      assert.equal(outlines.length, expected.length)
      for (const [index, outline] of outlines.entries()) {
        const target = snapshot.targets.find(t => t.id === expected[index]!.id)!
        const sheet = pdf.getPage(target.page - 1)
        const dest = outline.lookup(PDFName.of('Dest'), PDFArray)
        assert.equal(dest.get(0)!.toString(), sheet.ref.toString())
        assert.ok(Math.abs(dest.lookup(2, PDFNumber).asNumber() * 25.4 / 72 - target.xMm) < .2)
        assert.ok(Math.abs((sheet.getHeight() - dest.lookup(3, PDFNumber).asNumber()) * 25.4 / 72 - target.yMm) < .2)
      }
    }
  }
  const printSnapshot = async (id: string, result: Awaited<ReturnType<typeof preview>>) => {
    // A fresh window receives a JSON copy only after the preview has been destroyed.
    const snapshot: PrintDocument = JSON.parse(JSON.stringify(result.snapshot))
    const print = await browser.newPage()
    try {
      await print.setContent(snapshot.html)
      await print.evaluate(async () => { await document.fonts.ready; await Promise.all([...document.images].map(image => image.decode())) })
      const { completePdf } = await nodeLibrary()
      const events: RenderEvent[] = []
      const bytes = await completePdf(await print.pdf({ preferCSSPageSize: true, printBackground: true }), snapshot, undefined, {
        onEvent(event) { events.push(event) }
      })
      await writeFile(path.join(directory, `${id}-events.json`), JSON.stringify(events, null, 2))
      assert.equal(events.length, 2)
      assert.deepEqual(events[0], { type: 'stage', stage: 'export' })
      assert.deepEqual(events[1], { type: 'completed', result: 'pdf', pageCount: result.report.pageCount, warnings: [], warningCount: 0 })
      await inspectPdf(id, bytes, result.report, snapshot)
    } finally { await print.close() }
  }
  for (const scenario of usageScenarios) it(`${scenario.id}: browser preview, disposed snapshot and Node export`, async () => {
    await writeFile(path.join(directory, `${scenario.id}-request.json`), JSON.stringify(scenario, null, 2))
    const result = await preview(scenario)
    for (const marker of scenario.markers) assert.equal(result.text.split(marker).length - 1, 1, marker)
    assert.ok(result.report.pageCount >= scenario.minPages)
    if (scenario.labels) assert.deepEqual(result.report.pageLabels?.map(label => label.label), scenario.labels)
    if (scenario.id === 'research-report') assert.equal(result.report.diagnostics.footnotes.placed, 1)
    if (scenario.id === 'expense-dashboard') { assert.deepEqual(result.controls, ['Reviewed by Alex']); assert.equal(result.rasterImages, 1)
      assert.deepEqual(result.chartPixels, [[22, 78, 99, 255], [0, 0, 0, 0], [22, 78, 99, 255], [22, 78, 99, 255]])
      assert.equal(result.snapshot.outline[0]?.title, 'Expense dashboard run 1'); assert.equal(/<script\b/i.test(result.snapshot.html), false) }
    await printSnapshot(`${scenario.id}-snapshot`, result)
    const { renderPdf } = await nodeLibrary()
    const { source, ...settings } = scenario.request
    const output = await renderPdf({ html: source, ...settings }, { ...scenario.options, executablePath: await chromiumExecutable() })
    assert.equal(output.report.pageCount, result.report.pageCount)
    await inspectPdf(`${scenario.id}-node`, output.bytes, output.report, result.snapshot)
  })
  it('CLI: invoice file with embedded CSS and generated TOC', async () => {
    const scenario = usageScenarios[0]!
    const file = path.join(directory, 'invoice-source.html'), pdf = path.join(directory, 'invoice-cli.pdf'), reportFile = path.join(directory, 'invoice-cli-report.json')
    await writeFile(file, `<style>${scenario.request.css}</style>${scenario.request.source}`)
    await exec(process.execPath, ['dist/cli.js', file, '--toc', '--output', pdf, '--report', reportFile, '--force', '--executable-path', await chromiumExecutable()])
    const report: PaginationReport = JSON.parse(await readFile(reportFile, 'utf8'))
    assert.equal(report.toc?.entries[0]?.title, '采购发票 / Purchase invoice')
    await inspectPdf('invoice-cli', await readFile(pdf), report)
  })
  it('script defaults: the dashboard stays inert in both adapters', async () => {
    const { options: _options, ...scenario } = usageScenarios[2]!
    const result = await preview(scenario, 'dashboard-inert')
    assert.equal(result.snapshot.outline[0]?.title, 'Awaiting data')
    assert.ok(result.text.includes('DASHBOARD-PENDING') && !result.text.includes('DASHBOARD-READY'))
    await printSnapshot('dashboard-inert-snapshot', result)
    const { renderPdf } = await nodeLibrary(), { source, ...settings } = scenario.request
    const output = await renderPdf({ html: source, ...settings }, { executablePath: await chromiumExecutable() })
    assert.equal(output.report.outline?.[0]?.title, 'Awaiting data')
    await inspectPdf('dashboard-inert-node', output.bytes, output.report, result.snapshot)
  })
  it('missing logo: preserve the previous preview, abort Node, then explicitly replace', async () => {
    const request = { ...usageScenarios[0]!.request, source: '<h1 id="invoice">Invoice with missing logo</h1><img src="data:image/png;base64,broken"><p>INVOICE-BODY</p>' }
    const retained = await page.evaluate(async request => {
      const entry = '/browser.js', { PaginatedView } = await import(entry) as typeof import('../src/index.js')
      const view = new PaginatedView(document.querySelector('#preview')!)
      try { const previous = await view.render({ source: '<h1>Approved invoice</h1>' })
        let code = ''; try { await view.render({ ...request, resourceMode: 'error' }) } catch (error) { code = (error as { code: string }).code }
        return { code, connected: previous.frame.isConnected, text: previous.pages[0]!.textContent }
      } finally { view.destroy() }
    }, request)
    assert.equal(retained.code, 'RESOURCE_FAILED'); assert.ok(retained.connected && retained.text?.includes('Approved invoice'))
    const { renderPdf } = await nodeLibrary(), { source, ...settings } = request
    await assert.rejects(renderPdf({ html: source, ...settings, resourceMode: 'error' }, { executablePath: await chromiumExecutable() }), { code: 'RESOURCE_FAILED' })
    const output = await renderPdf({ html: source, ...settings }, { executablePath: await chromiumExecutable(), scripts: { enabled: true },
      failurePolicy: failure => failure.code === 'RESOURCE_ERROR' ? { action: 'replace', fragment: { html: '<p>LOGO-UNAVAILABLE</p>' } } : { action: 'abort' } })
    assert.deepEqual(output.report.diagnostics.preparation?.failures.map(f => [f.code, f.action]), [['RESOURCE_ERROR', 'replace']])
    await inspectPdf('invoice-fallback-node', output.bytes, output.report)
  })
})
