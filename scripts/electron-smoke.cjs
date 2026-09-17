// Run with a host-provided Electron executable; Pageweft does not install Electron.
const { app, BrowserWindow } = require("electron")
const { createServer } = require("node:http")
const { readFileSync, writeFileSync, mkdtempSync } = require("node:fs")
const { tmpdir } = require("node:os")
const { join, resolve } = require("node:path")
const { pathToFileURL } = require("node:url")
const assert = require("node:assert/strict")

const root = resolve(__dirname, "..")
const mixedPages = process.argv.includes("--mixed-pages")
const work = mkdtempSync(join(tmpdir(), "pageweft-electron-"))
app.setPath("userData", join(work, "profile"))
app.setName("Pageweft compatibility check")
app.commandLine.appendSwitch("disable-background-networking")
const server = createServer((request, response) => {
  response.setHeader("Content-Type", request.url === "/browser.js" ? "text/javascript" : "text/html")
  response.end(request.url === "/browser.js" ? readFileSync(join(root, "dist/index.js"))
    : '<!doctype html><div id="preview"></div>')
})
const timer = setTimeout(() => { console.error("Electron verification timed out"); app.exit(1) }, 60_000)

app.whenReady().then(async () => {
  app.dock?.hide()
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve) })
  const preview = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } })
  const print = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } })
  try {
    await preview.loadURL(`http://127.0.0.1:${server.address().port}`)
    const result = await preview.webContents.executeJavaScript(`(async () => {
      const { PaginatedView } = await import('/browser.js');
      const view = new PaginatedView(document.querySelector('#preview'));
      const logo = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="red"/></svg>');
      const result = await view.render({
        source: '<section><h1>CHAPTER_ONE</h1><p>BODY_ONE</p></section><section class="wide"><h1>CHAPTER_TWO</h1><p>BODY_TWO</p></section>',
        format: 'A5', marginMm: 20, outline: true, resourceMode: 'error',
        css: '@page{size:A5;margin:20mm}@page wide{size:${mixedPages ? "A4 landscape" : "A5"};margin:15mm}.wide{page:wide}' +
          'section:not(.h2p-page){break-after:page}[data-pageweft-footer]{justify-content:center;gap:3mm;--pageweft-page-number-style:upper-roman}',
        pageTemplate: {header: '<img style="width:8mm;height:8mm" src="' + logo + '"><span>LOGO_HEADER</span>',
          footer: '<span data-pageweft-page></span> / <span data-pageweft-pages></span>'}
      });
      const data = {snapshot: result.printDocument, warnings: result.report.warnings,
        headers: result.frame.contentDocument.querySelectorAll('[data-pageweft-header]').length};
      view.destroy(); return data;
    })()`)
    assert.equal(result.snapshot.pageCount, 2)
    assert.deepEqual(result.snapshot.pageSizes.map(page => [page.widthMm, page.heightMm]), [[148, 210], [mixedPages ? 297 : 148, 210]])
    assert.equal(result.headers, 2)
    assert.deepEqual(result.warnings, [])
    await print.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(result.snapshot.html)}`)
    await print.webContents.executeJavaScript(`(async () => {
      await document.fonts.ready; await Promise.all([...document.images].map(image => image.decode()));
      document.querySelectorAll('[data-pageweft-footer]').forEach(node => node.removeAttribute('aria-hidden'));
    })()`)
    print.webContents.debugger.attach("1.3")
    const tree = await print.webContents.debugger.sendCommand("Accessibility.getFullAXTree")
    const text = tree.nodes.filter(node => node.role?.value === "StaticText").map(node => node.name?.value)
    assert.ok(text.includes("I") && text.includes("II") && !text.includes("0"), JSON.stringify(text))
    print.webContents.debugger.detach()
    await print.webContents.executeJavaScript(`document.querySelectorAll('[data-pageweft-footer]').forEach(node => node.setAttribute('aria-hidden', 'true'))`)
    const bytes = await print.webContents.printToPDF({ preferCSSPageSize: true, printBackground: true })
    const { PDFDocument } = require("pdf-lib")
    const raw = await PDFDocument.load(bytes)
    console.log(JSON.stringify({ electron: process.versions.electron, chromium: process.versions.chrome, mixedPages,
      expectedSizes: result.snapshot.pageSizes,
      actualSizes: raw.getPages().map(page => ({ widthMm: page.getWidth() * 25.4 / 72, heightMm: page.getHeight() * 25.4 / 72 })) }))
    const { completePdf } = await import(pathToFileURL(join(root, "dist/node.js")).href)
    const completed = await completePdf(bytes, result.snapshot)
    const output = join(work, "verified.pdf")
    writeFileSync(output, completed)
    console.log(JSON.stringify({ electron: process.versions.electron, chromium: process.versions.chrome,
      node: process.versions.node, pages: result.snapshot.pageCount, headers: result.headers, counters: text, output }))
  } finally {
    preview.destroy(); print.destroy(); server.close(); clearTimeout(timer); app.quit()
  }
}).catch(error => { console.error(error); app.exit(1) })
