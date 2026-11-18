import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import puppeteer, { type Browser, type Page } from "puppeteer-core"
import { chromiumExecutable } from "./support/chromium.js"
import { createDocsServer } from "../docs/server/http-server.js"
import { readdir } from "node:fs/promises"

const completed = async (page: Page) => {
  await page.waitForSelector('[data-status][data-state="complete"], [data-status][data-state="error"]', { timeout: 20_000 })
  const status = await page.$eval('[data-status]', n => ({ state: (n as HTMLElement).dataset.state, message: n.textContent }))
  assert.equal(status.state, 'complete', `${await page.$eval('[data-example]', n => (n as HTMLSelectElement).value)}: ${status.message}`)
}
const edit = (page: Page, selector: string, value: string) => page.$eval(selector, (node, value) => {
  (node as HTMLInputElement).value = value
  node.dispatchEvent(new Event("input", { bubbles: true }))
}, value)

describe("published developer documentation", () => {
  let browser: Browser
  let site: { url: string; close: () => Promise<void> }
  before(async () => {
    const server = createDocsServer("docs/dist/public", "/html2pdf/")
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const address = server.address()
    assert.ok(address && typeof address !== "string")
    site = { url: `http://127.0.0.1:${address.port}/html2pdf/`, close: () => new Promise((resolve) => server.close(() => resolve())) }
    browser = await puppeteer.launch({ executablePath: await chromiumExecutable(), headless: true })
  })
  after(async () => { await browser?.close(); await site?.close() })

  it("exposes a runnable front-matter numbering example with matching TOC labels", async () => {
    const page = await browser.newPage()
    try {
      await page.goto(site.url)
      await completed(page)
      await page.select('[data-example]', 'numbering')
      await completed(page)
      const frame = page.frames().find((item) => item !== page.mainFrame())!
      assert.deepEqual(await frame.$$eval('.h2p-output > .h2p-page', (pages) => pages.map(p => (p as HTMLElement).dataset.pageweftPageLabel)), ["", "i", "1", "2", "A-1"])
      assert.deepEqual(await frame.$$eval('.h2p-output [data-pageweft-page-number]', (slots) => slots.map(s => s.textContent)), ["1", "2", "A-1"])
      const code = await page.$eval('[data-code]', (node) => (node as HTMLTextAreaElement).value)
      assert.match(code, /sections/)
      assert.match(code, /lower-roman/)
    } finally { await page.close() }
  })

  it("opens the playground first and gives narrow screens a working page reader", async () => {
    const page = await browser.newPage()
    try {
      await page.setViewport({ width: 693, height: 750 })
      await page.goto(site.url)
      await completed(page)
      assert.equal(await page.$eval('[data-nav][aria-current]', (node) => (node as HTMLElement).dataset.nav), "playground")
      const area = await page.$eval('.pg-preview-scroll', (node) => ({ top: node.getBoundingClientRect().top, height: node.clientHeight, scroll: node.scrollTop }))
      assert.ok(area.top < 280, JSON.stringify(area))
      assert.ok(area.height > 350, JSON.stringify(area))
      assert.equal(area.scroll, 0, "fresh previews start at the first page")
      await page.click('[data-page-next]')
      await page.waitForFunction(() => (document.querySelector('[data-page-current]') as HTMLInputElement).value === "2")
      assert.ok(await page.$eval('.pg-preview-scroll', (node) => node.scrollTop > 0))
      await edit(page, '[data-page-current]', "1")
      await page.$eval('[data-page-current]', (node) => node.dispatchEvent(new Event("change", { bubbles: true })))
      assert.ok(await page.$eval('.pg-preview-scroll', (node) => node.scrollTop < 30))
      await page.select('[data-zoom]', "page")
      await page.click('.pg-settings summary')
      await page.select('[data-format]', "Letter")
      await edit(page, '[data-margin]', "12")
      await page.click('[data-apply-settings]')
      await completed(page)
      assert.equal(await page.$eval('.pg-settings', (node) => (node as HTMLDetailsElement).open), false)
      assert.equal(await page.$eval('[data-paper-summary]', (node) => node.textContent), "Letter · 12 mm")
      assert.equal(await page.$eval('[data-page-current]', (node) => (node as HTMLInputElement).value), "1")
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      for (const width of [693, 1280, 390]) {
        await page.setViewport({ width, height: 750 })
        await page.click('[data-input-mode="url"]')
        assert.equal(await page.$eval('.pg-url-empty', (node) => node.checkVisibility()), true)
        assert.equal(await page.$$eval('[data-run], .pg-sample, .pg-sidebar, .pg-mobile-switch, .pg-workspace', (nodes) => nodes.some((node) => node.checkVisibility())), false)
        await page.click('[data-input-mode="html"]')
        assert.equal(await page.$eval('[data-run]', (node) => node.checkVisibility()), true)
      }
    } finally { await page.close() }
  })

  it("keeps one preview scroll container with document TOC links and zoom changes", async () => {
    const page = await browser.newPage()
    try {
      await page.setViewport({ width: 693, height: 750 })
      await page.goto(site.url)
      await completed(page)
      await page.select('[data-example]', 'toc')
      await completed(page)
      for (const zoom of ['fit', 'page', '1', 'fit']) {
        await page.select('[data-zoom]', zoom)
        await page.waitForFunction(() => {
          const doc = document.querySelector<HTMLIFrameElement>('[data-preview] iframe')!.contentDocument!
          return doc.documentElement.scrollHeight <= doc.documentElement.clientHeight + 1
        }, { timeout: 2000 })
      }
      const frame = page.frames().find((item) => item !== page.mainFrame())!
      assert.equal(await frame.$('[data-pageweft-navigation]'), null)
      await frame.$eval('[data-pageweft-toc] a[href="#chapter-2"]', (node) => (node as HTMLAnchorElement).click())
      assert.equal(await frame.evaluate(() => scrollY), 0, 'TOC links scroll the outer reader')
      await page.waitForFunction(() => document.querySelector('.pg-preview-scroll')!.scrollTop > 0, { timeout: 2000 })
    } finally { await page.close() }
  })

  it("renders every preset with real pagination from a subpath deployment", async () => {
    const page = await browser.newPage()
    const failures: string[] = []
    page.on("pageerror", (error) => failures.push(String(error)))
    try {
      await page.goto(`${site.url}#/playground`)
      await completed(page)
      const examples = await page.$$eval('[data-example] option', (options) => options.map((option) => (option as HTMLOptionElement).value))
      for (const example of examples) {
        await page.select("[data-example]", example)
        await completed(page)
        const report = await page.$eval("[data-report]", (node) => JSON.parse(node.textContent!))
        assert.ok(report.pageCount > 0, example)
        assert.equal(report.diagnostics.pageOverflow.count, 0, example)
        const frame = page.frames().find((frame) => frame !== page.mainFrame())!
        assert.equal(await frame.$$eval(".h2p-page", (pages) => pages.length), report.pageCount)
        assert.ok(await frame.$$eval(".h2p-page", (pages) => pages.every((page) => page.classList.contains('h2p-page-blank') || page.textContent!.trim().length > 0)), `${example}: no accidental empty pages`)
        if (example === 'lists') {
          assert.ok(report.diagnostics.lists.continuationCount > 0)
          assert.ok(await frame.$('li[value="10"]'))
          assert.ok(await frame.$('ol[reversed]'))
          const text = await page.evaluate(() => {
            const input = new DOMParser().parseFromString(document.querySelector<HTMLTextAreaElement>('[data-html]')!.value, 'text/html')
            const output = document.querySelector<HTMLIFrameElement>('[data-preview] iframe')!.contentDocument!
            return [input.body.textContent!, [...output.querySelectorAll('.h2p-page-body')].map(n => n.textContent).join('')].map(t => t.replace(/\s/g, ''))
          })
          assert.equal(text[1], text[0], 'all nested list prose survives exactly once')
        }
        if (example === 'ledger') {
          assert.ok(report.pageCount > 1)
          assert.equal(await frame.$$eval('.acceptance > tfoot', nodes => nodes.length), 1)
          assert.ok(await frame.$$eval('.acceptance', tables => tables.every(t => t.querySelectorAll(':scope > thead > tr').length === 2)))
          const descriptions = await frame.$$eval('.acceptance > tbody > tr', rows => rows.flatMap(row => [...row.querySelectorAll(':scope > td')].map(td => td.textContent)))
          for (const item of ['靠墙书架', '绘图套装', '作品文件夹']) assert.equal(descriptions.filter(text => text === item).length, 1, item)
          assert.equal(await frame.$$eval('.kit tbody tr', rows => rows.length), 3)
        }
        if (example === 'long-notes') {
          assert.equal(report.diagnostics.footnotes.placed, 6)
          assert.ok(report.diagnostics.footnotes.continuationCount > 0)
          assert.ok(await frame.$('[data-h2p-footnote-continuation]'))
          assert.ok(await frame.$$eval('.h2p-footnotes', areas => areas.filter(a => a.textContent!.trim()).every(a => parseFloat(getComputedStyle(a).paddingTop) >= 10)))
        }
        if (example === 'annotations') {
          assert.ok(report.pageCount >= 6, 'the review manuscript spans several pages')
          assert.equal(report.diagnostics.footnotes.placed, 1)
          assert.equal(report.diagnostics.annotations.placed, 4)
          assert.ok(await frame.$('.h2p-main-flow .h2p-footnotes'))
          assert.ok(await frame.$('.h2p-annotations .h2p-annotation'))
          const sheets = await frame.$$eval('.h2p-page', nodes => nodes.map(node => ({
            annotated: !!node.querySelector('.h2p-annotation'),
            width: node.querySelector('.h2p-page-body')!.getBoundingClientRect().width
          })))
          assert.ok(sheets.filter(sheet => sheet.annotated).length >= 3)
          assert.ok(sheets.filter(sheet => !sheet.annotated).length >= 2)
          assert.ok(sheets.some((sheet, index) => !sheet.annotated && sheets.slice(0, index).some(previous => previous.annotated) && sheets.slice(index + 1).some(next => next.annotated)), 'unannotated pages appear between annotated pages')
          assert.ok(sheets.filter(sheet => !sheet.annotated).every(sheet => sheet.width > sheets.find(item => item.annotated)!.width + 100))
          assert.ok(await frame.$('.h2p-annotations.review-notes'))
        }
        if (example === 'binding') {
          assert.ok(report.diagnostics.blankPageCount > 0)
          assert.ok(await frame.$$eval('.opening h1', headings => headings.every(h => Number((h.closest('.h2p-page') as HTMLElement).dataset.pageNumber) % 2 === 1)))
          assert.equal(report.pageLabels.find((label: { label: string }) => label.label)?.label, '一')
          assert.equal(report.outline.length, 3)
        }
        if (example === 'graphics') {
          assert.ok(report.diagnostics.decisions.some((d: { code: string }) => d.code.includes('SCALE')))
          assert.ok(await frame.$eval('.archive-mark', image => image instanceof HTMLImageElement && image.complete && image.naturalWidth === 120))
        }
        if (example === 'form') {
          const values = await frame.evaluate(() => ({
            event: document.querySelector<HTMLInputElement>('[name=event]')!.value,
            room: document.querySelector<HTMLSelectElement>('[name=room]')!.value,
            returned: document.querySelector<HTMLInputElement>('[name=returned]')!.checked,
            repair: document.querySelector<HTMLInputElement>('[name=repair]')!.checked,
            ok: document.querySelector<HTMLInputElement>('[name=condition][value=ok]')!.checked,
            notes: document.querySelector<HTMLTextAreaElement>('[name=notes]')!.value
          }))
          assert.deepEqual(values, { event: '一条街的阅读地图', room: 'workshop', returned: true, repair: false, ok: true,
            notes: '录音笔、话筒及计时器均已归还。\n线缆分别收入标记袋；收纳袋放回设备柜第二层。' })
        }
        if (example === 'handbook') {
          assert.equal(report.toc.entries.length, 3)
          assert.equal(report.outline[1].children.length, 2)
          assert.ok(await frame.$$eval('.web-tools', nodes => nodes.every(n => getComputedStyle(n).display === 'none')))
          assert.match(await frame.$eval('.h2p-output', n => n.textContent!), /café/)
        }
        if (example === 'dynamic') {
          assert.match(await frame.$eval('#weekly-summary', n => n.textContent!), /报名 46 人次，到场 39 人次；到场率 84\.8%/)
          assert.ok(await frame.$('img[data-pageweft-canvas]'))
          assert.ok(await frame.$eval('img[data-pageweft-canvas]', n => n.getBoundingClientRect().right <= n.closest('.h2p-page-body')!.getBoundingClientRect().right + 1), 'the chart labels must not be clipped by the page')
        }
        if (example === 'fallback') {
          assert.ok(await frame.$('.photo-unavailable'))
          assert.equal(await frame.$('.optional-logo'), null)
          assert.equal(await frame.$('.inspection-photo'), null)
          assert.match(JSON.stringify(report), /"action":"replace"/)
          assert.match(JSON.stringify(report), /"action":"skip"/)
        }
        if (example === "toc") {
          assert.equal(report.toc.entries.length, 3)
          assert.equal(await frame.$('[data-pageweft-navigation]'), null)
          await frame.$eval('.h2p-output [data-pageweft-toc] a[href="#chapter-2"]', (node) => (node as HTMLAnchorElement).click())
          assert.ok(await frame.$("#chapter-2"))
        }
        if (example === "table") {
          assert.ok(report.pageCount >= 2)
          assert.equal(await frame.$$eval('tbody tr', (rows) => rows.length), 59)
          assert.ok(await frame.$$eval('.h2p-page', (pages) => pages.filter((page) => page.querySelector('tbody')).every((page) => page.querySelector('thead'))))
        }
        if (example === "footnotes") assert.equal(report.diagnostics.footnotes.placed, 6)
        if (example === "named-pages") {
          const sheets = report.diagnostics.pageGeometry.pages as { name: string; width: number }[]
          assert.equal(sheets[0]!.name, "cover")
          assert.ok(sheets.some(page => page.name === "wide" && page.width === 297))
          assert.equal(sheets.at(-1)!.name, "body")
          assert.equal(await frame.$$eval('tbody tr', rows => rows.length), 28)
          const sizes = await frame.$$eval('.h2p-page', pages => pages.map(page => page.getBoundingClientRect().width))
          assert.ok(Math.max(...sizes) > Math.min(...sizes) * 1.9)
          const centers = await frame.$$eval('.h2p-page', pages => pages.map(page => {
            const rect = page.getBoundingClientRect()
            return rect.left + rect.width / 2
          }))
          assert.ok(Math.max(...centers) - Math.min(...centers) < 1, "mixed paper sizes share a center line")
        }
        if (example === "research") {
          assert.equal(report.diagnostics.pageGeometry.width, 148)
          assert.equal(report.pageCount, 3)
          assert.equal(report.toc, undefined)
          assert.deepEqual(report.outline.map((entry: { title: string; children: { title: string }[] }) =>
            [entry.title, ...entry.children.map((child) => child.title)]), [["山间书店：阅读空间研究", "01 研究计划", "02 设计讨论"]])
          assert.equal(await frame.$('[data-page-number="1"] [data-pageweft-header]'), null)
          assert.equal(await frame.$('[data-page-number="1"] [data-pageweft-footer]'), null)
          assert.equal((await frame.$$('[data-pageweft-header] svg')).length, report.pageCount - 1)
          assert.equal(await frame.$eval('[data-pageweft-footer]', (node) => getComputedStyle(node).getPropertyValue('--pageweft-page-number-style').trim()), 'upper-roman')
        }
        if (example === "interview") {
          assert.ok(report.pageCount >= 3)
          assert.ok(report.diagnostics.decisions.some((entry: { code: string }) => entry.code === 'TABLE_CELL_SPLIT'))
          const text = await page.evaluate(() => {
            const source = new DOMParser().parseFromString(document.querySelector<HTMLTextAreaElement>('[data-html]')!.value, 'text/html')
            const output = document.querySelector<HTMLIFrameElement>('[data-preview] iframe')!.contentDocument!
            return [source, output].map((doc) => [...doc.querySelectorAll('tbody tr td:nth-child(2)')].map((cell) => cell.textContent).join('').replace(/\s/g, ''))
          })
          assert.equal(text[1], text[0], 'long cell text must survive exactly once')
          assert.ok(await frame.$$eval('.h2p-page', (pages) => pages.filter((page) => page.querySelector('tbody')).every((page) => page.querySelector('thead'))))
          assert.ok(await frame.$$eval('td', (cells) => cells.every((cell) => getComputedStyle(cell).fontSize === '13px')))
        }
        if (example === "reading") {
          assert.equal(report.pageCount, 1)
          const chart = await frame.$eval('img[data-pageweft-canvas]', async (image) => {
            await image.decode()
            const canvas = document.createElement('canvas')
            canvas.width = image.naturalWidth; canvas.height = image.naturalHeight
            const context = canvas.getContext('2d')!
            context.drawImage(image, 0, 0)
            const label = context.getImageData(32, 70, 120, 65).data
            return { pixel: [...context.getImageData(210, 108, 1, 1).data],
              hasLabel: label.some((value, index) => index % 4 === 0 && value < 150 && label[index + 3] === 255) }
          })
          assert.deepEqual(chart.pixel, [39, 128, 108, 255], 'the first Canvas bar must be painted')
          assert.ok(chart.hasLabel, 'Canvas text must also be painted when preparing an inert document')
        }
        if (example === "invoice") {
          assert.equal(report.pageCount, 1)
          const amounts = await frame.$$eval('[aria-label="报价明细"] tbody tr', (rows) => rows.map((row) =>
            [...row.querySelectorAll('td')].slice(1).map((cell) => Number.parseFloat(cell.textContent!.replaceAll(',', '')))))
          for (const [quantity, price, subtotal] of amounts) assert.equal(quantity! * price!, subtotal)
          assert.equal(amounts.reduce((sum, row) => sum + row[2]!, 0), 18_000)
        }
      }
      assert.deepEqual(failures, [])
    } finally { await page.close() }
  })

  it("filters examples accessibly and compares oversize policies without losing the preview", async () => {
    const page = await browser.newPage()
    try {
      await page.setViewport({ width: 1440, height: 850 })
      await page.goto(site.url)
      await completed(page)
      assert.equal(await page.$$eval('[data-example] optgroup', groups => groups.length), 3)
      assert.ok(await page.$eval('[data-examples]', node => node.scrollHeight > node.clientHeight))
      await edit(page, '[data-search]', 'rowspan')
      assert.deepEqual(await page.$$eval('[data-preset]:not([hidden])', buttons => buttons.map(b => (b as HTMLElement).dataset.preset)), ['ledger'])
      await page.click('[data-preset="ledger"]')
      await completed(page)
      await edit(page, '[data-search]', '没有这个示例')
      assert.ok(await page.$eval('[data-no-examples]', n => !(n as HTMLElement).hidden))
      await edit(page, '[data-search]', '')
      await page.select('[data-example]', 'graphics')
      await completed(page)
      const previous = await page.$eval('[data-report]', n => n.textContent)
      await page.click('.pg-settings summary')
      await page.select('[data-oversize]', 'error')
      await page.click('[data-apply-settings]')
      await page.waitForSelector('[data-status][data-state=error]')
      assert.match(await page.$eval('[data-status]', n => n.textContent!), /上次成功预览仍保留/)
      assert.equal(await page.$eval('[data-report]', n => n.textContent), previous)
      await page.click('.pg-settings summary')
      await page.select('[data-oversize]', 'overflow')
      await page.click('[data-apply-settings]')
      await completed(page)
      assert.ok(await page.$eval('[data-report]', n => JSON.parse(n.textContent!).diagnostics.decisions.some((d: { code: string }) => d.code === 'OVERSIZE_OVERFLOW')))
      assert.ok(await page.$eval('[data-preview] iframe', n => {
        const figure = (n as HTMLIFrameElement).contentDocument!.querySelector('.floor-plan')!
        return figure.getBoundingClientRect().width > figure.closest('.h2p-page-body')!.getBoundingClientRect().width
      }), 'overflow mode keeps the oversized figure width')
      await page.click('[data-reset]')
      await completed(page)
      assert.equal(await page.$eval('[data-oversize]', n => (n as HTMLSelectElement).value), 'scale')
    } finally { await page.close() }
  })

  it("recomputes script data and clears runtime policy when restoring another example", async () => {
    const page = await browser.newPage()
    try {
      const response = await page.goto(site.url)
      const csp = response!.headers()['content-security-policy']!
      assert.match(csp, /script-src[^;]*'nonce-/)
      assert.doesNotMatch(csp.split(';').find(d => d.includes('script-src'))!, /unsafe-inline/)
      await completed(page)
      assert.equal(await page.evaluate(() => {
        const script = document.createElement('script')
        script.textContent = 'document.documentElement.dataset.unauthorizedScript = "executed"'
        document.head.append(script)
        return document.documentElement.dataset.unauthorizedScript
      }), undefined, 'unnonced host scripts remain blocked by CSP')
      await page.select('[data-example]', 'dynamic')
      await completed(page)
      assert.match(await page.$eval('[data-script-status]', n => n.textContent!), /已启用/)
      const source = await page.$eval('[data-html]', n => (n as HTMLTextAreaElement).value)
      await edit(page, '[data-html]', source.replace('data-attended>10', 'data-attended>12'))
      await page.click('[data-run]')
      await completed(page)
      assert.match(await page.$eval('[data-preview] iframe', n => (n as HTMLIFrameElement).contentDocument!.querySelector('#weekly-summary')!.textContent!), /到场 41 人次/)
      await page.select('[data-example]', 'fallback')
      await completed(page)
      assert.match(await page.$eval('[data-code]', n => (n as HTMLTextAreaElement).value), /failurePolicy:/)
      await page.select('[data-example]', 'article')
      await completed(page)
      assert.match(await page.$eval('[data-script-status]', n => n.textContent!), /默认不执行/)
      assert.doesNotMatch(await page.$eval('[data-code]', n => (n as HTMLTextAreaElement).value), /failurePolicy:|"scripts":/)
    } finally { await page.close() }
  })

  it("retains preset options in edited drafts and snippets, and clears them when switching sources", async () => {
    const page = await browser.newPage()
    try {
      await page.goto(site.url)
      await completed(page)
      await page.select('[data-example]', 'research')
      await completed(page)
      await edit(page, '[data-margin]', '20')
      await page.click('[data-run]')
      await completed(page)
      await page.click('[data-open-code]')
      for (const target of ['browser', 'node']) {
        await page.select('[data-target]', target)
        const code = await page.$eval('[data-code]', (node) => (node as HTMLTextAreaElement).value)
        assert.match(code, /"pageTemplate":/)
        assert.match(code, /"titleAttribute": "data-bookmark"/)
        assert.match(code, /"marginMm": 20/)
        assert.match(code, /"resourceMode": "error"/)
      }
      await page.click('[data-close-code]')
      await page.evaluate(() => { location.hash = '#/docs/browser' })
      await page.waitForSelector('[data-article] h1')
      await page.click('[data-nav="playground"]')
      await completed(page)
      assert.equal((await page.$eval('[data-report]', (node) => JSON.parse(node.textContent!))).outline[0].children.length, 2)
      await page.select('[data-example]', 'reading')
      await completed(page)
      const source = await page.$eval('[data-html]', (node) => (node as HTMLTextAreaElement).value)
      await edit(page, '[data-html]', source.replace('data-hours>12', 'data-hours>16'))
      await page.evaluate(() => { location.hash = '#/docs/browser' })
      await page.waitForSelector('[data-article] h1')
      await page.click('[data-nav="playground"]')
      await completed(page)
      assert.match(await page.$eval('[data-preview] iframe', (node) =>
        (node as HTMLIFrameElement).contentDocument!.querySelector('img[data-pageweft-canvas]')!.getAttribute('alt')!), /六月阅读16小时/)
      await page.click('[data-open-code]')
      await page.select('[data-target]', 'node')
      const code = await page.$eval('[data-code]', (node) => (node as HTMLTextAreaElement).value)
      assert.match(code, /"scripts":\s*\{\s*"enabled": true/)
      assert.match(code, /"minScale": 0.8/)
      assert.doesNotMatch(code, /"pageTemplate":/)
      await page.click('[data-close-code]')
      await page.select('[data-example]', 'article')
      await completed(page)
      assert.match(await page.$eval('.pg-status-detail', (node) => node.textContent!), /默认不执行/)
      await page.click('[data-open-code]')
      assert.doesNotMatch(await page.$eval('[data-code]', (node) => (node as HTMLTextAreaElement).value), /"(?:scripts|pageTemplate|minScale|outline)":/)
    } finally { await page.close() }
  })

  it("updates integration code, retains the last result after errors and cancels a run", async () => {
    const page = await browser.newPage()
    try {
      await page.goto(`${site.url}#/playground`)
      await completed(page)
      await edit(page, "[data-html]", "<h1>Developer edited content</h1>")
      await edit(page, "[data-css]", "h1 { color: navy; }")
      await page.click("[data-run]")
      await completed(page)
      await edit(page, "[data-margin]", "-1")
      await page.click("[data-run]")
      await page.waitForFunction(() => document.querySelector("[data-status]")?.textContent?.includes("INPUT_INVALID"))
      assert.equal(await page.$eval("[data-preview] iframe", (node) =>
        (node as HTMLIFrameElement).contentDocument!.querySelector("h1")?.textContent), "Developer edited content")
      await edit(page, "[data-margin]", "14")
      await page.click("[data-open-code]")
      await page.select("[data-target]", "node")
      const code = await page.$eval("[data-code]", (node) => (node as HTMLTextAreaElement).value)
      assert.match(code, /pageweft\/node/)
      assert.match(code, /Developer edited content/)
      assert.match(code, /color: navy/)
      await page.click("[data-copy]")
      await page.waitForFunction(() => /代码已/.test(document.querySelector("[data-copy-status]")?.textContent ?? ""))
      await page.click("[data-close-code]")
      await page.evaluate(() => {
        document.querySelector<HTMLButtonElement>("[data-run]")!.click()
        document.querySelector<HTMLButtonElement>("[data-cancel]")!.click()
      })
      await page.waitForSelector('[data-status][data-state="cancelled"]')
      assert.match(await page.$eval('[data-status]', node => node.textContent!), /已取消/)
      assert.equal(await page.$eval("[data-preview] iframe", (node) =>
        (node as HTMLIFrameElement).contentDocument!.querySelector("h1")?.textContent), "Developer edited content")
      await page.click("[data-reset]")
      await completed(page)
      assert.match(await page.$eval("[data-html]", (node) => (node as HTMLTextAreaElement).value), /荷塘月色/)
      await page.setViewport({ width: 390, height: 844 })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true)
    } finally { await page.close() }
  })

  it("shows pagination progress and retains warnings on successful completion", async () => {
    const page = await browser.newPage()
    try {
      await page.goto(`${site.url}#/playground`)
      await completed(page)
      const outcome = await page.evaluate(async () => {
        const status = document.querySelector<HTMLElement>('[data-status]')!
        const messages: string[] = []
        const finished = new Promise<void>(resolve => {
          const observer = new MutationObserver(() => {
            messages.push(status.textContent ?? "")
            if (status.dataset.state === "complete" || status.dataset.state === "error") {
              observer.disconnect()
              resolve()
            }
          })
          observer.observe(status, { attributes: true, childList: true, subtree: true })
        })
        const input = document.querySelector<HTMLTextAreaElement>('[data-html]')!
        input.value = '<h1>Observed report</h1><img src="data:image/png;base64,broken">' + '<p style="break-after:page">Body</p>'.repeat(40)
        input.dispatchEvent(new Event("input", { bubbles: true }))
        document.querySelector<HTMLButtonElement>('[data-run]')!.click()
        await finished
        return { messages, state: status.dataset.state, status: status.textContent,
          warnings: document.querySelector('[data-warnings]')!.textContent }
      })
      assert.equal(outcome.state, "complete")
      assert.ok(outcome.messages.some(message => /正在排版 · 第 \d+ 轮/.test(message)), JSON.stringify(outcome.messages))
      assert.ok(outcome.messages.some(message => message.includes("图片资源加载失败")), JSON.stringify(outcome.messages))
      assert.ok(Number(outcome.warnings) > 0)
      assert.match(outcome.status!, /有提示，请检查内容/)
    } finally { await page.close() }
  })

  it("supports file tabs, keyboard navigation, zoom, modal focus and compact view switching", async () => {
    const page = await browser.newPage()
    try {
      await page.setViewport({ width: 1280, height: 900 })
      await page.goto(`${site.url}#/playground`)
      await completed(page)
      await page.click('[data-preset="table"]')
      await completed(page)
      assert.equal(await page.$eval('[data-preset="table"]', (node) => node.getAttribute("aria-pressed")), "true")
      await page.click("[data-focus-preview]")
      assert.equal(await page.$eval(".pg-editor", (node) => getComputedStyle(node).display), "none")
      await page.click("[data-focus-preview]")
      await page.waitForSelector("[data-html]", { visible: true })
      await page.click("#pg-css-tab")
      assert.equal(await page.$eval("#pg-html-panel", (node) => (node as HTMLElement).hidden), true)
      await page.keyboard.press("ArrowLeft")
      assert.equal(await page.$eval("#pg-html-tab", (node) => node.getAttribute("aria-selected")), "true")
      await edit(page, "[data-html]", "<h1>Keyboard preview</h1>")
      assert.equal(await page.$eval("[data-dirty]", (node) => (node as HTMLElement).dataset.modified), "true")
      await page.focus("[data-html]")
      await page.keyboard.down("Control")
      await page.keyboard.press("Enter")
      await page.keyboard.up("Control")
      await completed(page)
      assert.equal(await page.$eval("[data-dirty]", (node) => (node as HTMLElement).dataset.modified), "false")
      await page.select("[data-zoom]", "1")
      assert.equal(await page.$eval("[data-preview]", (node) => (node as HTMLElement).style.zoom), "1")
      await page.click("#pg-report-tab")
      assert.equal(await page.$eval("#pg-preview-panel", (node) => (node as HTMLElement).hidden), true)
      await page.keyboard.press("ArrowLeft")
      await page.select("[data-zoom]", "fit")
      await page.click("[data-open-code]")
      await page.waitForSelector("dialog[open]")
      await page.keyboard.press("Escape")
      assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute("data-open-code")), true)
      for (const width of [390, 360]) {
        await page.setViewport({ width, height: 844, isMobile: true, hasTouch: true })
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true)
        assert.equal(await page.$eval(".pg-editor", (node) => getComputedStyle(node).display), "none")
        await page.click('[data-mobile="editor"]')
        await page.waitForSelector("[data-html]", { visible: true })
        await page.click('[data-mobile="result"]')
        await page.waitForSelector("[data-preview]", { visible: true })
        const dimensions = await page.$eval("[data-run]", (node) => ({ width: node.clientWidth, height: node.clientHeight }))
        assert.ok(dimensions.width >= 44 && dimensions.height >= 42)
      }
    } finally { await page.close() }
  })

  it("hides documentation entry points while keeping direct routes and playground drafts", async () => {
    const page = await browser.newPage()
    try {
      await page.setViewport({ width: 1280, height: 900 })
      await page.goto(`${site.url}#/playground`)
      await completed(page)
      assert.equal(await page.$("#storybook-preview-iframe"), null)
      await page.click('[data-open-code]')
      assert.equal(await page.$$eval('a[href^="#/docs/"]', (links) => links.some((link) => link.checkVisibility())), false)
      await page.click('[data-close-code]')
      await edit(page, "[data-html]", "<h1>Keep my draft while reading docs</h1>")
      await page.evaluate(() => { location.hash = '#/docs/getting-started' })
      await page.waitForSelector("[data-article] h1")
      await page.click('[data-nav="playground"]')
      await completed(page)
      assert.equal(await page.$eval("[data-html]", (node) => (node as HTMLTextAreaElement).value), "<h1>Keep my draft while reading docs</h1>")
    } finally { await page.close() }
  })

  it("loads the entered URL from its sole action and keyboard shortcut, preserving the last result on failure", async () => {
    const page = await browser.newPage()
    const requests: string[] = []
    try {
      await page.setViewport({ width: 693, height: 750 })
      await page.setRequestInterception(true)
      page.on('request', (request) => {
        if (!request.url().includes('/api/source?')) { void request.continue(); return }
        const url = new URL(request.url()).searchParams.get('url')!
        requests.push(url)
        void request.respond({ status: url.endsWith('/fail') ? 502 : 200, contentType: 'application/json', body: JSON.stringify({
          url, contentType: 'text/html', html: `<h1>${url}</h1>`, error: '网页暂时无法加载'
        }) })
      })
      await page.goto(site.url)
      await completed(page)
      await page.click('[data-input-mode="url"]')
      await edit(page, '[data-url]', 'https://example.com/first')
      await page.click('[data-load-url]')
      await completed(page)
      assert.equal(await page.$eval('.pg-url-empty', (node) => node.checkVisibility()), false)
      assert.equal(await page.$eval('.pg-editor', (node) => node.checkVisibility()), false)
      assert.equal(await page.$eval('.pg-preview-scroll', (node) => node.checkVisibility()), true)
      await edit(page, '[data-url]', 'https://example.com/second')
      assert.match(await page.$eval('[data-url-note]', (node) => node.textContent!), /当前预览.*点击加载/)
      await page.focus('[data-url]')
      await page.keyboard.down('Control')
      await page.keyboard.press('Enter')
      await page.keyboard.up('Control')
      await completed(page)
      assert.deepEqual(requests, ['https://example.com/first', 'https://example.com/second'])
      await edit(page, '[data-url]', 'https://example.com/fail')
      await page.click('[data-load-url]')
      await page.waitForSelector('[data-status][data-state="error"]')
      assert.equal(await page.$eval('[data-preview] iframe', (node) => (node as HTMLIFrameElement).contentDocument!.querySelector('h1')!.textContent), 'https://example.com/second')
      await page.click('[data-edit-import]')
      assert.equal(await page.$eval('[data-html]', (node) => node.checkVisibility()), true)
      assert.match(await page.$eval('[data-html]', (node) => (node as HTMLTextAreaElement).value), /example.com\/second/)
      assert.equal(await page.$eval('[data-run]', (node) => node.checkVisibility()), true)
    } finally { await page.close() }
  })

  it("imports large HTML and all stylesheets and rejects private destinations through the real API", async () => {
    const rejected = await fetch(`${site.url}api/source?url=${encodeURIComponent("http://127.0.0.1/")}`)
    assert.equal(rejected.status, 400)
    assert.match((await rejected.json() as { error: string }).error, /公网/)
    const page = await browser.newPage()
    const sheets: string[] = []
    try {
      await page.setRequestInterception(true)
      page.on("request", (request) => {
        if (request.url().includes("/api/source?")) {
          const query = new URL(request.url()).searchParams
          if (query.get("kind") === "css") {
            const url = query.get("url")!
            sheets.push(url)
            const html = url.endsWith("0.css") ? `/*${"x".repeat(500_001)}*/` : "h1 { color: rgb(12, 34, 56); --asset: url(./asset.svg); }"
            void request.respond({ status: 200, contentType: "application/json", body: JSON.stringify({ url: "https://cdn.example.com/styles/final.css", html, contentType: "text/css" }) })
            return
          }
          void request.respond({ status: 200, contentType: "application/json", body: JSON.stringify({
            url: "https://example.com/article/", contentType: "text/html", html: `<html lang="en" dir="rtl"><head><title>Imported</title><style>body { width: 60vw; max-width: 550px; } h1 { color: navy; }</style>${Array.from({ length: 6 }, (_, i) => `<link rel="stylesheet" href="${i}.css">`).join("")}<style media="print">h1 { color: rgb(0, 128, 0); } .article h1 { font-weight: 700; }</style><style media="screen">h1 { color: pink; }</style></head><body class="article" data-imported="yes"><h1>Imported URL document</h1><p>Static article content.</p><a href="../guide">Guide</a><script>window.parent.importExecuted = true</script><!--${"x".repeat(1_500_001)}--></body></html>`
          }) })
        } else void request.continue()
      })
      await page.goto(`${site.url}#/playground`)
      await completed(page)
      await page.select('[data-example]', 'reading')
      await completed(page)
      await page.click('[data-input-mode="url"]')
      await page.type("[data-url]", "https://example.com/article/")
      await page.click('[data-url-form] button[type="submit"]')
      await page.waitForFunction(() => document.querySelector("[data-url-note]")?.textContent?.includes("已导入"))
      await completed(page)
      const frame = page.frames().find((item) => item !== page.mainFrame())!
      assert.equal(await frame.$eval("h1", (node) => node.textContent), "Imported URL document")
      assert.deepEqual(sheets, Array.from({ length: 6 }, (_, i) => `https://example.com/article/${i}.css`))
      assert.equal(await frame.$eval("h1", (node) => getComputedStyle(node).color), "rgb(0, 128, 0)")
      assert.equal(await frame.$eval("h1", node => getComputedStyle(node).direction), "rtl")
      assert.equal(await frame.$eval("h1", node => getComputedStyle(node).fontWeight), "700")
      assert.match(await frame.$eval("h1", node => getComputedStyle(node).getPropertyValue("--asset")), /https:\/\/cdn.example.com\/styles\/asset.svg/)
      assert.equal(await frame.$eval("html", node => node.getAttribute("lang")), "en")
      assert.equal(await frame.$eval("body", node => node.getAttribute("data-imported")), "yes")
      await page.setViewport({ width: 390, height: 844 })
      assert.equal(await frame.$eval(".h2p-page", (node) => {
        const paper = node.getBoundingClientRect()
        return paper.x >= 0 && paper.right <= innerWidth
      }), true, "author body widths must not crop the preview canvas")
      const html = await page.$eval("[data-html]", (node) => (node as HTMLTextAreaElement).value)
      assert.match(html, /https:\/\/example.com\/guide/)
      assert.doesNotMatch(html, /<(?:script|style|link)\b/)
      assert.match(html, /<html[^>]+dir="rtl"/)
      assert.match(html, /<body[^>]+class="article"/)
      await page.click("[data-open-code]")
      const code = await page.$eval("[data-code]", (node) => (node as HTMLTextAreaElement).value)
      assert.match(code, /Imported URL document/)
      assert.doesNotMatch(code, /scripts:|"(?:minScale|resourceMode)":|getContext/)
      assert.match(await page.$eval('.pg-status-detail', (node) => node.textContent!), /默认不执行/)
    } finally { await page.close() }
  })

  it("opens every guide and resolves its local navigation and package links", async () => {
    const pages = (await readdir("docs/content")).filter((name) => name.endsWith(".md")).map((name) => name.replace(/\.md$/, ""))
    assert.equal(pages.length, 6)
    const page = await browser.newPage()
    try {
      for (const entry of pages) {
        await page.goto(`${site.url}#/docs/${entry}`)
        await page.waitForSelector("[data-article] h1", { timeout: 20_000 })
        const links = await page.$$eval("[data-article] a", (links) => links.map((link) => (link as HTMLAnchorElement).href))
        for (const link of links) {
          if (!link.startsWith(site.url)) continue
          const route = new URL(link).hash
          if (route.startsWith("#/docs/")) assert.ok(pages.includes(route.split("?")[0]!.split("/").at(-1)!), `broken guide link: ${link}`)
          else if (route !== "#/playground") assert.equal((await fetch(link)).status, 200, link)
        }
      }
    } finally { await page.close() }
  })
})
