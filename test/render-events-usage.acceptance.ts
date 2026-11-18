import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, before, describe, it } from 'node:test'
import { promisify } from 'node:util'
import puppeteer, { type Browser } from 'puppeteer-core'
import { PDFDocument } from 'pdf-lib'
import type { PaginatedView, PaginatedViewRequest, PaginationReport, RenderEvent, RenderOptions } from '../src/index.js'
import { electricityExample } from '../docs/src/playground/electricity-example.js'
import electricityData from '../docs/src/playground/samples/electricity-data.js'
import { electricityAppendix, expenseDashboard, expenses, invoice, invoiceMarkers, invoiceWithLogo, observationMarkers } from './scenarios/lifecycle-documents.js'
import { chromiumExecutable } from './support/chromium.js'
import { nodeLibrary } from './support/library.js'

const exec = promisify(execFile)
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
type Request = PaginatedViewRequest & { source: string }
type RecordedEvent = { atMs: number; event: RenderEvent }
type Controls = Pick<RenderOptions, 'scripts' | 'timeoutMs'> & {
  action?: 'continue' | 'replace'; cancelAfterPage?: number; retainInvoice?: boolean
}
type Outcome = { events: RecordedEvent[]; report?: PaginationReport; error?: { code: string; message: string }; unchangedAfterEnd: boolean }
const electricity: Request = { ...electricityExample.request, source: String(electricityExample.request.source) + electricityAppendix, outline: true, toc: true }
const isTerminal = ({ event }: RecordedEvent) => ['completed', 'failed', 'cancelled'].includes(event.type)
const counts = (markers: readonly string[]) => markers.map(text => ({ text, count: 1 }))

function checkEvents(outcome: Outcome, expected: 'completed' | 'failed' | 'cancelled', result?: 'preview' | 'pdf') {
  const { events, report } = outcome
  assert.deepEqual(events[0]?.event, { type: 'stage', stage: 'prepare' })
  assert.equal(events.filter(isTerminal).length, 1)
  const last = events.at(-1)!.event
  assert.equal(last.type, expected)
  assert.ok(outcome.unchangedAfterEnd, 'No notifications after the terminal event, including during cleanup')
  for (const [index, record] of events.entries()) assert.ok(record.atMs >= (events[index - 1]?.atMs ?? 0))
  const pages = new Map<number, number>()
  for (const { event } of events) if (event.type === 'progress') {
    assert.ok(event.currentPage >= (pages.get(event.pass) ?? 0), 'Pages cannot go backwards within a pagination pass')
    pages.set(event.pass, event.currentPage)
  }
  if (last.type === 'completed') {
    assert.equal(outcome.error, undefined)
    assert.ok(report)
    assert.equal(last.result, result)
    assert.equal(last.pageCount, report.pageCount)
    assert.equal(last.warningCount, report.diagnostics.warningCount)
    assert.deepEqual(last.warnings, report.warnings)
    assert.deepEqual(events.flatMap(({ event }) => event.type === 'stage' ? [event.stage] : []),
      result === 'pdf' ? ['prepare', 'layout', 'export'] : ['prepare', 'layout'])
  } else if (last.type === 'failed' || last.type === 'cancelled') {
    assert.ok(outcome.error)
    assert.equal(last.error.code, outcome.error.code)
    assert.equal(last.error.message, outcome.error.message)
  }
}

describe('render lifecycle in real document workflows', () => {
  let browser: Browser, directory: string, url: string, executablePath: string, bundle = ''
  const requests: { url: string; status: number; at: string }[] = []
  const cases: { id: string; status: 'passed' | 'failed'; error?: string }[] = []
  const pdfs: { file: string; pageCount: number; sha256: string; markers: { text: string; count: number }[]; minImages: number }[] = []
  const server = createServer((request, response) => {
    const pathname = new URL(request.url!, 'http://localhost').pathname
    const status = pathname === '/logo.svg' ? 404 : pathname === '/expenses-failed.json' ? 503 : 200
    requests.push({ url: request.url!, status, at: new Date().toISOString() })
    response.writeHead(status, { 'access-control-allow-origin': '*', 'cache-control': 'no-store',
      'content-type': pathname === '/browser.js' ? 'text/javascript' : pathname.endsWith('.json') ? 'application/json' : 'text/html' })
    if (pathname.startsWith('/expenses')) setTimeout(() => response.end(JSON.stringify(status === 200 ? expenses : { error: 'Service unavailable' })), 100)
    else response.end(pathname === '/browser.js' ? bundle : pathname === '/logo.svg' ? 'Logo not found' : '<!doctype html><main id="preview"></main>')
  })
  before(async () => {
    directory = process.env.PAGEWEFT_SCENARIO_OUTPUT
      ? path.join(process.env.PAGEWEFT_SCENARIO_OUTPUT, 'lifecycle') : await mkdtemp(path.join(tmpdir(), 'pageweft-lifecycle-'))
    await mkdir(directory, { recursive: true })
    bundle = await readFile('dist/index.js', 'utf8')
    executablePath = await chromiumExecutable()
    browser = await puppeteer.launch({ executablePath, headless: true })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    url = `http://127.0.0.1:${address.port}`
    await writeFile(path.join(directory, 'environment.json'), JSON.stringify({ node: process.version, browser: await browser.version(),
      browserBundleSha256: sha256(Buffer.from(bundle)), nodeBundleSha256: sha256(await readFile('dist/node.js')),
      electricitySnapshot: { source: electricityData.source, retrieved: electricityData.retrieved, sha256: electricityData.sha256 } }, null, 2))
  })
  after(async () => {
    try {
      if (directory) {
        await writeFile(path.join(directory, 'network.json'), JSON.stringify(requests, null, 2))
        await writeFile(path.join(directory, 'manifest.json'), JSON.stringify({ cases, pdfs }, null, 2))
      }
    } finally {
      await browser?.close()
      server.closeAllConnections()
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
      if (!process.env.PAGEWEFT_SCENARIO_OUTPUT && directory) await rm(directory, { recursive: true, force: true })
    }
  })
  const scenario = (id: string, run: () => Promise<void>) => it(id, { timeout: 120_000 }, async () => {
    try { await run(); cases.push({ id, status: 'passed' }) }
    catch (error) { cases.push({ id, status: 'failed', error: error instanceof Error ? error.stack ?? error.message : String(error) }); throw error }
  })
  const save = (id: string, value: unknown) => writeFile(path.join(directory, `${id}.json`), JSON.stringify(value, null, 2))
  const browserRun = async (id: string, request: Request, controls: Controls = {}) => {
    await save(`${id}-request`, { request, controls })
    const page = await browser.newPage()
    try {
      await page.setViewport({ width: 1280, height: 960 })
      await page.goto(url)
      const outcome = await page.evaluate(async ({ request, controls, invoice }) => {
        const entry = '/browser.js'
        const { PaginatedView } = await import(entry) as typeof import('../src/index.js')
        const view = new PaginatedView(document.querySelector('#preview')!)
        ;(window as typeof window & { scenarioView: PaginatedView }).scenarioView = view
        const previous = controls.retainInvoice ? await view.render(invoice) : undefined
        const controller = new AbortController(), events: RecordedEvent[] = [], started = performance.now()
        let report: PaginationReport | undefined, error: Outcome['error'], text = '', snapshot = '', visibleAtCompletion = false
        try {
          const rendered = await view.render(request, {
            ...(controls.scripts ? { scripts: controls.scripts } : {}), timeoutMs: controls.timeoutMs ?? 90_000, signal: controller.signal,
            ...(controls.action ? { failurePolicy() { return controls.action === 'replace'
              ? { action: 'replace' as const, fragment: { html: '<p>LOGO-UNAVAILABLE</p>' } } : { action: 'continue' as const } } } : {}),
            onEvent(event) {
              events.push({ atMs: performance.now() - started, event })
              if (event.type === 'completed') visibleAtCompletion = !!document.querySelector<HTMLIFrameElement>('#preview iframe')?.contentDocument?.querySelector('.h2p-page')
              if (event.type === 'progress' && controls.cancelAfterPage && event.currentPage >= controls.cancelAfterPage) controller.abort('User cancelled after seeing pages')
            }
          })
          report = rendered.report; text = rendered.pages.map(page => page.textContent).join('\n'); snapshot = rendered.printDocument.html
        } catch (cause) { const failure = cause as { code: string; message: string }; error = { code: failure.code, message: failure.message } }
        const count = events.length
        const retained = !!previous?.frame.isConnected && previous.pages.some(page => page.textContent?.includes('INVOICE-TOTAL'))
        let retryPageCount = 0
        if (controls.retainInvoice && error) retryPageCount = (await view.render(invoice)).pageCount
        await new Promise(resolve => setTimeout(resolve, 30))
        return { events, ...(report ? { report } : {}), ...(error ? { error } : {}), unchangedAfterEnd: events.length === count,
          text, snapshot, visibleAtCompletion, retained, retryPageCount }
      }, { request, controls, invoice })
      await save(`${id}-events`, outcome)
      await page.screenshot({ path: path.join(directory, `${id}-preview.png`) })
      return outcome
    } finally {
      try { await page.evaluate(() => (window as typeof window & { scenarioView?: PaginatedView }).scenarioView?.destroy()) }
      finally { await page.close() }
    }
  }
  const nodeRun = async (id: string, request: Request, controls: Controls = {}) => {
    await save(`${id}-request`, { request, controls })
    const { renderPdf } = await nodeLibrary(), { source, ...settings } = request
    const controller = new AbortController(), events: RecordedEvent[] = [], started = performance.now()
    let report: PaginationReport | undefined, bytes: Uint8Array | undefined, error: Outcome['error']
    try {
      const output = await renderPdf({ html: source, ...settings }, { executablePath, allowRemoteResources: true,
        ...(controls.scripts ? { scripts: controls.scripts } : {}), timeoutMs: controls.timeoutMs ?? 90_000, signal: controller.signal,
        ...(controls.action ? { failurePolicy() { return controls.action === 'replace'
          ? { action: 'replace' as const, fragment: { html: '<p>LOGO-UNAVAILABLE</p>' } } : { action: 'continue' as const } } } : {}),
        onEvent(event) {
          events.push({ atMs: performance.now() - started, event })
          if (event.type === 'progress' && controls.cancelAfterPage && event.currentPage >= controls.cancelAfterPage) controller.abort('User cancelled after seeing pages')
        }
      })
      report = output.report; bytes = output.bytes
    } catch (cause) { const failure = cause as { code: string; message: string }; error = { code: failure.code, message: failure.message } }
    const count = events.length
    await new Promise(resolve => setTimeout(resolve, 30))
    const outcome = { events, ...(report ? { report } : {}), ...(error ? { error } : {}), unchangedAfterEnd: count === events.length }
    await save(`${id}-events`, outcome)
    return { ...outcome, bytes }
  }
  const savePdf = async (id: string, outcome: Awaited<ReturnType<typeof nodeRun>>, markers = counts(invoiceMarkers), minImages = 0) => {
    assert.ok(outcome.bytes && outcome.report)
    checkEvents(outcome, 'completed', 'pdf')
    const pdf = await PDFDocument.load(outcome.bytes)
    assert.equal(pdf.getPageCount(), outcome.report.pageCount)
    assert.equal(outcome.report.diagnostics.pageOverflow.count, 0)
    for (const [index, sheet] of pdf.getPages().entries()) {
      const geometry = outcome.report.diagnostics.pageGeometry.pages![index]!
      assert.ok(Math.abs(sheet.getWidth() * 25.4 / 72 - geometry.width) < .5)
      assert.ok(Math.abs(sheet.getHeight() * 25.4 / 72 - geometry.height) < .5)
    }
    const file = `${id}.pdf`
    await writeFile(path.join(directory, file), outcome.bytes)
    pdfs.push({ file, pageCount: pdf.getPageCount(), sha256: sha256(outcome.bytes), markers, minImages })
  }

  scenario('electricity: real data, live multi-pass progress and PDF', async () => {
    const preview = await browserRun('electricity-browser', electricity)
    checkEvents(preview, 'completed', 'preview')
    assert.ok(preview.visibleAtCompletion)
    const output = await nodeRun('electricity-node', electricity)
    assert.equal(output.report?.pageCount, preview.report?.pageCount)
    for (const outcome of [preview, output]) {
      assert.ok(outcome.report && outcome.report.pageCount >= 120)
      assert.ok(outcome.events.some(({ event }) => event.type === 'progress' && event.currentPage >= 2 && event.currentPage < outcome.report!.pageCount))
      assert.ok(outcome.events.some(({ event }) => event.type === 'progress' && event.pass > 1))
    }
    for (const marker of observationMarkers) assert.equal(preview.text.split(marker).length - 1, 1, marker)
    await savePdf('electricity-node', output, counts(observationMarkers))
  })
  for (const action of ['continue', 'replace'] as const) scenario(`HTTP 404: ${action}, warnings and complete invoice`, async () => {
    const request = invoiceWithLogo(`${url}/logo.svg?case=${action}`)
    const controls = { action, scripts: { enabled: true } }
    const preview = await browserRun(`logo-${action}-browser`, request, controls)
    const output = await nodeRun(`logo-${action}-node`, request, controls)
    for (const [index, outcome] of [preview, output].entries()) {
      checkEvents(outcome, 'completed', index === 0 ? 'preview' : 'pdf')
      const pending = outcome.events.find(({ event }) => event.type === 'issue' && event.issue.code === 'RESOURCE_ERROR' && event.issue.action === 'pending')
      assert.ok(pending?.event.type === 'issue' && pending.event.issue.id)
      const issueId = pending.event.issue.id
      assert.deepEqual(outcome.events.flatMap(({ event }) => event.type === 'issue' && event.issue.id === issueId ? [event.issue.action] : []),
        ['pending', action])
      assert.ok(outcome.report!.diagnostics.warningCount > 0)
    }
    assert.ok(requests.some(request => request.url === `/logo.svg?case=${action}` && request.status === 404))
    for (const marker of invoiceMarkers) assert.equal(preview.text.split(marker).length - 1, 1)
    await savePdf(`logo-${action}`, output, counts(action === 'replace' ? [...invoiceMarkers, 'LOGO-UNAVAILABLE'] : invoiceMarkers))
  })
  scenario('HTTP 503: async data failure, retain preview, recover with live chart', async () => {
    const failed = expenseDashboard(`${url}/expenses-failed.json`)
    const scripts = { enabled: true, ready: 'signal' as const, timeoutMs: 1500 }
    const preview = await browserRun('service-failed-browser', failed, { scripts, retainInvoice: true })
    const output = await nodeRun('service-failed-node', failed, { scripts })
    for (const outcome of [preview, output]) {
      checkEvents(outcome, 'failed')
      assert.equal(outcome.error?.code, 'PREPARATION_FAILED')
      assert.ok(outcome.events.some(({ event }) => event.type === 'issue' && event.issue.action === 'pending' && event.issue.message.includes('HTTP 503')))
      assert.ok(!outcome.events.some(({ event }) => event.type === 'stage' && event.stage === 'export'))
    }
    assert.equal(output.bytes, undefined)
    assert.ok(preview.retained && preview.retryPageCount >= 2)
    assert.ok(requests.some(request => request.url === '/expenses-failed.json' && request.status === 503))
    const recovered = expenseDashboard(`${url}/expenses.json`)
    const ready = await browserRun('service-recovered-browser', recovered, { scripts })
    checkEvents(ready, 'completed', 'preview')
    assert.ok(ready.text.includes('DATA-READY / RUN-1') && !ready.text.includes('DATA-PENDING'))
    assert.ok(ready.snapshot.includes('data:image/png') && ready.snapshot.includes('Reviewed by Alex'))
    assert.ok(!/<script\b/.test(ready.snapshot))
    await savePdf('service-recovered', await nodeRun('service-recovered-node', recovered, { scripts }),
      counts(['DATA-READY / RUN-1', 'Reviewed by Alex', ...expenses.map(row => row.marker)]), 1)
    assert.ok(requests.some(request => request.url === '/expenses.json' && request.status === 200))
  })
  scenario('browser: cancel after real pages, preserve approved invoice and retry', async () => {
    const outcome = await browserRun('cancel-browser', electricity, { cancelAfterPage: 2, retainInvoice: true })
    checkEvents(outcome, 'cancelled')
    assert.equal(outcome.error?.code, 'RENDER_ABORTED')
    assert.ok(outcome.events.some(({ event }) => event.type === 'progress' && event.currentPage >= 2 && event.currentPage < 120))
    assert.ok(outcome.retained && outcome.retryPageCount >= 2)
  })
  scenario('Node: cancel after real pages, preserve saved invoice and retry', async () => {
    const approved = await nodeRun('approved-invoice', invoice)
    checkEvents(approved, 'completed', 'pdf'); assert.ok(approved.bytes)
    const file = path.join(directory, 'cancel-retry.pdf')
    await writeFile(file, approved.bytes)
    const previousHash = sha256(await readFile(file))
    const cancelled = await nodeRun('cancel-node', electricity, { cancelAfterPage: 2 })
    checkEvents(cancelled, 'cancelled')
    assert.equal(cancelled.error?.code, 'RENDER_ABORTED')
    assert.equal(cancelled.bytes, undefined)
    assert.equal(sha256(await readFile(file)), previousHash)
    assert.ok(cancelled.events.some(({ event }) => event.type === 'progress' && event.currentPage >= 2 && event.currentPage < 120))
    const retry = await nodeRun('cancel-retry', { ...invoice, source: invoice.source + '<p>REVISION-2</p>' })
    await savePdf('cancel-retry', retry, counts([...invoiceMarkers, 'REVISION-2']))
    assert.notEqual(sha256(await readFile(file)), previousHash)
    await save('cancel-file-check', { previousHash, preservedOnCancellation: true, retryHash: sha256(await readFile(file)) })
  })
  scenario('layout: invalid page header fails without publishing a partial document', async () => {
    const request = { ...invoice, pageTemplate: { header: '<div style="height:500mm">Corporate letterhead does not fit on paper</div>' } }
    const preview = await browserRun('layout-failed-browser', request, { retainInvoice: true })
    const output = await nodeRun('layout-failed-node', request)
    for (const outcome of [preview, output]) {
      checkEvents(outcome, 'failed')
      assert.equal(outcome.error?.code, 'CONTENT_OVERSIZE')
      const last = outcome.events.at(-1)!.event
      assert.ok(last.type === 'failed' && last.error.phase === 'layout')
    }
    assert.ok(preview.retained && preview.retryPageCount >= 2)
    assert.equal(output.bytes, undefined)
  })
  scenario('host: PDF ready, real disk write failure, retry the same bytes', async () => {
    const output = await nodeRun('save-host', invoice)
    checkEvents(output, 'completed', 'pdf'); assert.ok(output.bytes)
    const count = output.events.length, file = path.join(directory, 'missing-host-directory', 'invoice.pdf')
    await assert.rejects(writeFile(file, output.bytes), { code: 'ENOENT' })
    await assert.rejects(readFile(file), { code: 'ENOENT' })
    // The host owns saving. Retry the completed bytes without rendering again.
    await savePdf('save-retry', output)
    assert.equal(sha256(await readFile(path.join(directory, 'save-retry.pdf'))), sha256(output.bytes))
    assert.equal(output.events.length, count)
    await save('save-host-outcome', { sdk: 'completed', firstSave: 'ENOENT', retry: 'saved', renders: 1, sha256: sha256(output.bytes) })
  })
  scenario('CLI: PDF/report write failures never print completion; retry succeeds', async () => {
    const input = path.join(directory, 'cli-input.html')
    await writeFile(input, `<style>${invoice.css}</style>${invoice.source}`)
    // These are this scenario's own outputs. Old files must not satisfy checks after a failed command.
    for (const file of ['cli-report-save-failed.pdf', 'cli-retry.pdf', 'cli-retry-report.json']) {
      await rm(path.join(directory, file), { force: true })
    }
    const run = async (id: string, pdf: string, report: string) => {
      let outcome: { code: number; stdout: string; stderr: string }
      try {
        const result = await exec(process.execPath, ['dist/cli.js', input, '--output', pdf, '--report', report, '--force', '--executable-path', executablePath])
        outcome = { code: 0, ...result }
      } catch (cause) {
        const error = cause as { code: number; stdout: string; stderr: string }
        outcome = { code: error.code, stdout: error.stdout, stderr: error.stderr }
      }
      await save(id, outcome)
      return outcome
    }
    const missing = path.join(directory, 'missing-cli-directory'), partialPdf = path.join(directory, 'cli-report-save-failed.pdf')
    for (const failure of ['pdf', 'report'] as const) {
      const pdf = failure === 'pdf' ? path.join(missing, 'invoice.pdf') : partialPdf
      const report = path.join(missing, `${failure}.json`)
      const result = await run(`cli-${failure}-failure`, pdf, report)
      assert.equal(result.code, 3)
      assert.match(result.stderr, /正在生成 PDF/); assert.match(result.stderr, /正在保存 PDF/); assert.match(result.stderr, /ENOENT/)
      assert.doesNotMatch(result.stderr, /完成 ·/)
      await assert.rejects(readFile(report), { code: 'ENOENT' })
      if (failure === 'pdf') await assert.rejects(readFile(pdf), { code: 'ENOENT' })
      else assert.ok((await PDFDocument.load(await readFile(pdf))).getPageCount() >= 2)
    }
    const pdf = path.join(directory, 'cli-retry.pdf'), report = path.join(directory, 'cli-retry-report.json')
    const retry = await run('cli-retry', pdf, report)
    assert.equal(retry.code, 0); assert.match(retry.stderr, /正在排版 · 第 \d+ 轮 · 第 \d+ 页/); assert.match(retry.stderr, /完成 ·/)
    const parsed: PaginationReport = JSON.parse(await readFile(report, 'utf8'))
    for (const file of [partialPdf, pdf]) {
      const bytes = await readFile(file), document = await PDFDocument.load(bytes)
      assert.equal(document.getPageCount(), parsed.pageCount)
      pdfs.push({ file: path.basename(file), pageCount: parsed.pageCount, sha256: sha256(bytes), markers: counts(invoiceMarkers), minImages: 0 })
    }
  })
})
