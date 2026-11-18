import { PaginatedView, PageweftError, type PaginationReport, type PaperFormat } from "../../../src/index.js"
import { integrationCode } from "./code.js"
import { renderScenario, type PlaygroundScenario } from "./scenario.js"
import { playgroundExamples } from "./examples.js"
import { playgroundTemplate } from "./template.js"
import { bindTabs } from "./tabs.js"
import { importWebpage } from "./url-source.js"
import "./playground.css"
import "./workspace.css"
import "./responsive.css"

type PlaygroundDraft = { scenario: PlaygroundScenario; example: string; url: string; urlMode: boolean; importedUrl: string }

export const createPlayground = (draft?: PlaygroundDraft) => {
  const element = document.createElement("main")
  element.className = "pg"
  element.dataset.mobileView = "result"
  element.dataset.inputMode = "html"
  element.dataset.urlLoaded = "false"
  element.innerHTML = playgroundTemplate
  const find = <T extends HTMLElement>(selector: string) => element.querySelector<T>(selector)!
  const html = find<HTMLTextAreaElement>("[data-html]")
  const css = find<HTMLTextAreaElement>("[data-css]")
  const sample = find<HTMLSelectElement>("[data-example]")
  const format = find<HTMLSelectElement>("[data-format]")
  const margin = find<HTMLInputElement>("[data-margin]")
  const landscape = find<HTMLInputElement>("[data-landscape]")
  const toc = find<HTMLInputElement>("[data-toc]")
  const oversize = find<HTMLSelectElement>("[data-oversize]")
  const status = find("[data-status]")
  const cancel = find<HTMLButtonElement>("[data-cancel]")
  const target = find<HTMLSelectElement>("[data-target]")
  const code = find<HTMLTextAreaElement>("[data-code]")
  const viewport = find("[data-preview]")
  const scroll = find(".pg-preview-scroll")
  const zoom = find<HTMLSelectElement>("[data-zoom]")
  const dialog = find<HTMLDialogElement>(".pg-code-dialog")
  let importedUrl = draft?.importedUrl ?? ""
  const updateUrl = () => {
    element.dataset.urlLoaded = String(Boolean(importedUrl))
    find('[data-edit-import]').hidden = !importedUrl
  }
  let paperWidth = 900
  let paperHeight = 1187
  let pageTops: number[] = []
  const currentPage = find<HTMLInputElement>("[data-page-current]")
  const previousPage = find<HTMLButtonElement>("[data-page-previous]")
  const nextPage = find<HTMLButtonElement>("[data-page-next]")
  const updatePage = () => {
    if (!pageTops.length) return
    const top = scroll.scrollTop / Number(viewport.style.zoom) + 40
    let index = 0
    while (index + 1 < pageTops.length && pageTops[index + 1]! <= top) index++
    currentPage.value = String(index + 1)
    previousPage.disabled = index === 0
    nextPage.disabled = index === pageTops.length - 1
  }
  const goToPage = (value: number) => {
    if (!Number.isFinite(value) || !pageTops.length) { updatePage(); return }
    const index = Math.max(0, Math.min(pageTops.length - 1, Math.trunc(value) - 1))
    scroll.scrollTo({ top: Math.max(0, pageTops[index]! - 16) * Number(viewport.style.zoom) })
    updatePage()
  }
  const fitPreview = () => {
    if (!scroll.clientWidth) return
    const offset = scroll.scrollTop / (Number(viewport.style.zoom) || 1)
    viewport.style.width = `${paperWidth}px`
    const widthScale = Math.min(1, scroll.clientWidth / paperWidth)
    viewport.style.zoom = String(zoom.value === "fit" ? widthScale : zoom.value === "page" ? Math.min(widthScale, scroll.clientHeight / paperHeight) : Number(zoom.value))
    scroll.scrollTop = offset * Number(viewport.style.zoom)
    updatePage()
  }
  const resize = new ResizeObserver(fitPreview)
  resize.observe(scroll)
  let view: PaginatedView | undefined
  let active: AbortController | undefined
  let importing: AbortController | undefined
  let revision = 0
  let completed = false
  let disposed = false
  const listeners = new AbortController()
  const downloads = new Map<string, ReturnType<typeof setTimeout>>()
  let renderedInput = ""
  let scenario: PlaygroundScenario = { request: { source: "" } }

  const request = (): PlaygroundScenario["request"] => ({
    ...scenario.request, source: html.value, css: css.value, format: format.value as PaperFormat,
    marginMm: Number(margin.value), landscape: landscape.checked, toc: toc.checked ? scenario.request.toc || true : false,
    oversizeMode: oversize.value as NonNullable<PlaygroundScenario['request']['oversizeMode']>
  })
  const updateDirty = () => {
    find("[data-paper-summary]").textContent = `${format.value}${landscape.checked ? " 横向" : ""} · ${margin.value} mm`
    const modified = renderedInput !== JSON.stringify(request())
    find("[data-dirty]").dataset.modified = String(modified)
    find("[data-dirty]").textContent = modified ? "待更新 ·" : "已同步预览"
  }
  const updateLines = () => {
    for (const [name, input] of [["html", html], ["css", css]] as const) {
      const lines = find(`[data-lines="${name}"]`)
      lines.textContent = Array.from({ length: input.value.split("\n").length }, (_, i) => i + 1).join("\n")
      lines.scrollTop = input.scrollTop
    }
  }
  const updateCode = () => {
    const environment = target.value === "node" ? "node" : "browser"
    code.value = integrationCode({ ...scenario, request: request() }, environment)
    find('[data-script-status]').textContent = scenario.options?.scripts?.enabled ? ' · 此示例已启用输入脚本' : ' · 输入脚本默认不执行'
    find("[data-code-note]").textContent = environment === "node"
      ? "安装 Pageweft 后保存为 render.mjs，运行 node render.mjs。需要本机 Chrome / Chromium。"
      : "安装 Pageweft 后放入支持 npm 导入的前端项目，并提供 #preview 容器。"
    find("[data-copy-status]").textContent = "代码使用当前编辑内容。"
  }
  const updateReport = (report: PaginationReport, elapsed: number) => {
    find("[data-pages]").textContent = String(report.pageCount)
    find("[data-duration]").textContent = `${(elapsed / 1000).toFixed(2)} s`
    find("[data-warnings]").textContent = String(report.diagnostics.warningCount)
    find("[data-overflow]").textContent = String(report.diagnostics.pageOverflow.count)
    find("[data-report]").textContent = JSON.stringify(report, null, 2)
  }
  const run = async () => {
    if (disposed) return
    importing?.abort("开始 HTML 预览")
    importing = undefined
    active?.abort("开始新的预览")
    const controller = new AbortController()
    active = controller
    const current = ++revision
    const started = performance.now()
    const input = request()
    status.textContent = "正在排版…"
    status.dataset.state = "pending"
    find("[data-run-label]").textContent = "排版中…"
    find("[data-load-url]").textContent = "排版中…"
    cancel.disabled = false
    const issues = new Map<string, string>()
    status.title = ""
    updateCode()
    try {
      view ??= new PaginatedView(find("[data-preview]"))
      const nonce = document.querySelector<HTMLScriptElement>('script[nonce]')?.nonce
      const result = await renderScenario(view, { ...scenario, request: input }, controller.signal, nonce, event => {
        if (disposed || current !== revision) return
        if (event.type === "stage") status.textContent = event.stage === "prepare" ? "正在准备内容…" : "正在排版…"
        if (event.type === "progress") status.textContent = event.currentPage === 0
          ? `正在排版 · 第 ${event.pass} 轮…` : `正在排版 · 第 ${event.pass} 轮 · 第 ${event.currentPage} 页`
        if (event.type === "issue") {
          const issue = event.issue
          const action = { pending: "等待处理", continue: "继续处理", keep: "保留内容", skip: "跳过内容", replace: "替换内容", abort: "停止处理" }[issue.action]
          issues.set(issue.id ?? `${issue.code}:${issue.sourceRef ?? issue.message}`, `${issue.message}（${action}）`)
          find("[data-warnings]").textContent = String(issues.size)
          status.title = [...issues.values()].join("；")
          status.textContent = `${issue.message} · ${action}`
        }
      })
      if (disposed || current !== revision) return
      completed = true
      renderedInput = JSON.stringify(input)
      updateDirty()
      // Only decorate the surrounding canvas; pagination and exported content stay source-driven.
      const previewDocument = result.frame.contentDocument!
      for (const node of [previewDocument.documentElement, previewDocument.body]) {
        node.style.setProperty("background", getComputedStyle(element).getPropertyValue("--pg-canvas").trim(), "important")
      }
      const geometries = result.report.diagnostics.pageGeometry.pages ?? [result.report.diagnostics.pageGeometry]
      paperWidth = Math.max(...geometries.map(page => page.width)) * 96 / 25.4 + 64
      paperHeight = Math.max(...geometries.map(page => page.height)) * 96 / 25.4 + 64
      pageTops = result.pages.map((page) => page.getBoundingClientRect().top)
      currentPage.disabled = false
      currentPage.max = String(result.pageCount)
      find("[data-page-total]").textContent = String(result.pageCount)
      scroll.scrollTop = 0
      fitPreview()
      scroll.scrollTo({ top: 0, left: 0 })
      updateReport(result.report, performance.now() - started)
      status.textContent = element.dataset.inputMode === "url" && !importedUrl ? "等待加载网址"
        : `已完成 · ${result.pageCount} 页${result.report.diagnostics.warningCount ? " · 有提示，请检查内容" : ""}`
      status.dataset.state = "complete"
    } catch (error) {
      if (disposed || current !== revision) return
      const cancelled = error instanceof PageweftError && ["RENDER_ABORTED", "RENDER_SUPERSEDED"].includes(error.code)
      const message = cancelled ? "已取消" : error instanceof PageweftError ? `${error.code} · ${error.message}` : String(error)
      status.textContent = `${message}${completed ? "；上次成功预览仍保留。" : ""}`
      status.dataset.state = cancelled ? "cancelled" : "error"
    } finally {
      if (current === revision) {
        active = undefined
        cancel.disabled = true
        find("[data-run-label]").textContent = "生成预览"
        find("[data-load-url]").textContent = "加载并预览"
      }
    }
  }
  const loadScenario = (next: PlaygroundScenario) => {
    scenario = next
    const { request } = next
    html.value = request.source
    css.value = request.css ?? ""
    format.value = request.format ?? "A4"
    margin.value = String(request.marginMm ?? 14)
    landscape.checked = request.landscape ?? false
    toc.checked = Boolean(request.toc)
    oversize.value = request.oversizeMode ?? 'scale'
  }
  const restore = () => {
    const example = playgroundExamples.find(({ id }) => id === sample.value) ?? playgroundExamples[0]!
    loadScenario(example)
    importedUrl = ""
    updateUrl()
    find("[data-example-title]").textContent = example.title
    for (const button of element.querySelectorAll<HTMLButtonElement>("[data-preset]")) {
      button.setAttribute("aria-pressed", String(button.dataset.preset === example.id))
    }
    find("[data-hint]").textContent = example.description
    updateCode()
    updateLines()
    updateDirty()
  }
  for (const category of new Set(playgroundExamples.map(example => example.category))) {
    const group = document.createElement('section')
    const heading = document.createElement('h3')
    heading.textContent = category
    group.append(heading)
    find('[data-examples]').append(group)
    const choices = document.createElement('optgroup')
    choices.label = category
    sample.append(choices)
    for (const example of playgroundExamples.filter(example => example.category === category)) {
      choices.append(new Option(example.title, example.id))
      const button = document.createElement("button")
      button.type = "button"
      button.dataset.preset = example.id
      button.dataset.search = [example.title, example.summary, ...example.features].join(' ').toLowerCase()
      button.title = example.features.join(' · ')
      const title = document.createElement("strong")
      title.textContent = example.title
      const description = document.createElement("small")
      description.textContent = example.summary
      button.append(title, description)
      group.append(button)
    }
  }
  restore()
  const on = (node: EventTarget, event: string, listener: EventListener) =>
    node.addEventListener(event, listener, { signal: listeners.signal })
  bindTabs(element, listeners.signal)
  on(find('[data-search]'), 'input', () => {
    const words = find<HTMLInputElement>('[data-search]').value.trim().toLowerCase().split(/\s+/)
    for (const button of element.querySelectorAll<HTMLButtonElement>('[data-preset]')) {
      button.hidden = !words.every(word => button.dataset.search!.includes(word))
    }
    for (const group of element.querySelectorAll<HTMLElement>('[data-examples] > section')) {
      group.hidden = !group.querySelector('[data-preset]:not([hidden])')
    }
    find('[data-no-examples]').hidden = Boolean(element.querySelector('[data-preset]:not([hidden])'))
  })
  on(element, "input", () => { updateCode(); updateLines(); updateDirty() })
  for (const [name, input] of [["html", html], ["css", css]] as const) {
    on(input, "scroll", () => { find(`[data-lines="${name}"]`).scrollTop = input.scrollTop })
  }
  on(zoom, "change", fitPreview)
  on(scroll, "scroll", updatePage)
  on(previousPage, "click", () => goToPage(Number(currentPage.value) - 1))
  on(nextPage, "click", () => goToPage(Number(currentPage.value) + 1))
  on(currentPage, "change", () => goToPage(Number(currentPage.value)))
  const paperSettings = find<HTMLDetailsElement>(".pg-settings")
  on(find("[data-apply-settings]"), "click", () => { paperSettings.open = false; void run() })
  on(element, "click", (event) => { if (event.target instanceof Node && !paperSettings.contains(event.target)) paperSettings.open = false })
  on(element, "keydown", (event) => {
    if ((event as KeyboardEvent).key === "Escape" && paperSettings.open) {
      paperSettings.open = false
      paperSettings.querySelector("summary")!.focus()
    }
  })
  for (const button of element.querySelectorAll<HTMLButtonElement>("[data-input-mode]")) {
    on(button, "click", () => {
      element.dataset.inputMode = button.dataset.inputMode
      find("[data-url-form]").hidden = button.dataset.inputMode !== "url"
      element.querySelectorAll("[data-input-mode]").forEach((item) => item.setAttribute("aria-pressed", String(item === button)))
      if (button.dataset.inputMode === "url") {
        find<HTMLButtonElement>('[data-mobile="result"]').click()
        if (!importedUrl) status.textContent = "等待加载网址"
        find("[data-url]").focus()
      } else {
        importing?.abort("切换到 HTML")
        if (completed && status.textContent === "等待加载网址") status.textContent = `已完成 · ${find('[data-pages]').textContent} 页`
      }
    })
  }
  on(find('[data-edit-import]'), 'click', () => {
    find<HTMLButtonElement>('[data-input-mode="html"]').click()
    find<HTMLButtonElement>('[data-mobile="editor"]').click()
  })
  on(find('[data-url]'), 'input', () => {
    find('[data-url-note]').textContent = importedUrl
      ? `当前预览：${new URL(importedUrl).hostname} · 点击加载以更新`
      : '读取公开网页与样式表'
  })
  on(find("[data-url-form]"), "submit", (event) => {
    event.preventDefault()
    importing?.abort()
    active?.abort()
    revision++
    active = undefined
    const controller = new AbortController()
    importing = controller
    cancel.disabled = false
    status.dataset.state = "pending"
    status.textContent = "正在加载网页…"
    find("[data-run-label]").textContent = "加载中…"
    find("[data-load-url]").textContent = "加载中…"
    void (async () => {
      try {
        const source = await importWebpage(find<HTMLInputElement>("[data-url]").value, controller.signal)
        if (disposed || controller.signal.aborted) return
        html.value = source.html
        css.value = source.css
        scenario = { request: { source: source.html } }
        oversize.value = 'scale'
        toc.checked = false
        importedUrl = source.url
        updateUrl()
        const note = find("[data-url-note]")
        note.textContent = `已导入 ${new URL(source.url).hostname}${source.warnings.length ? ` · ${source.warnings.join("；")}` : ""}`
        note.title = `${source.url}${source.warnings.length ? `；${source.warnings.join("；")}` : ""}`
        find("[data-example-title]").textContent = "导入的网页"
        find("[data-hint]").textContent = "已读取网页内容与样式，可继续编辑后预览。"
        element.querySelectorAll("[data-preset]").forEach((button) => button.setAttribute("aria-pressed", "false"))
        updateCode(); updateLines(); updateDirty()
        find<HTMLButtonElement>('[data-mobile="result"]').click()
        importing = undefined
        await run()
      } catch (error) {
        if (disposed || importing !== controller) return
        status.dataset.state = "error"
        status.textContent = controller.signal.aborted ? "网址加载已取消或超时；上次预览仍保留。" : error instanceof Error ? error.message : "网址加载失败。"
      } finally {
        if (importing === controller) { importing = undefined; cancel.disabled = true; find("[data-run-label]").textContent = "生成预览"; find("[data-load-url]").textContent = "加载并预览" }
      }
    })()
  })
  const expand = find<HTMLButtonElement>("[data-focus-preview]")
  on(expand, "click", () => {
    const expanded = element.dataset.expanded !== "true"
    element.dataset.expanded = String(expanded)
    expand.setAttribute("aria-pressed", String(expanded))
    expand.textContent = expanded ? "恢复分栏" : "展开预览"
    find<HTMLButtonElement>("#pg-preview-tab").click()
  })
  for (const button of element.querySelectorAll<HTMLButtonElement>("[data-preset]")) {
    on(button, "click", () => {
      sample.value = button.dataset.preset!
      sample.dispatchEvent(new Event("change", { bubbles: true }))
    })
  }
  on(find("[data-open-code]"), "click", () => { updateCode(); dialog.showModal() })
  on(find("[data-close-code]"), "click", () => dialog.close())
  for (const button of element.querySelectorAll<HTMLButtonElement>("[data-mobile]")) {
    on(button, "click", () => {
      element.dataset.mobileView = button.dataset.mobile
      element.querySelectorAll("[data-mobile]").forEach((item) => item.setAttribute("aria-pressed", String(item === button)))
    })
  }
  on(target, "change", updateCode)
  on(sample, "change", () => { restore(); void run() })
  on(find("[data-reset]"), "click", () => { restore(); void run() })
  const showResult = () => find<HTMLButtonElement>('[data-mobile="result"]').click()
  on(find("[data-run]"), "click", () => { showResult(); void run() })
  on(cancel, "click", () => { importing?.abort("点击了取消"); active?.abort("点击了取消") })
  on(element, "keydown", (event) => {
    const key = event as KeyboardEvent
    if ((key.metaKey || key.ctrlKey) && key.key === "Enter") {
      key.preventDefault()
      if (element.dataset.inputMode === "url") find<HTMLFormElement>('[data-url-form]').requestSubmit()
      else { showResult(); void run() }
    }
  })
  on(find("[data-copy]"), "click", () => {
    void (async () => {
      try {
        await navigator.clipboard.writeText(code.value)
        find("[data-copy-status]").textContent = "代码已复制"
      } catch {
        code.focus(); code.select()
        find("[data-copy-status]").textContent = "代码已选中，请按 ⌘ / Ctrl + C 复制。"
      }
    })()
  })
  on(find("[data-download]"), "click", () => {
    const url = URL.createObjectURL(new Blob([code.value], { type: "text/javascript;charset=utf-8" }))
    const link = document.createElement("a")
    link.href = url
    link.download = target.value === "node" ? "render.mjs" : "preview.js"
    link.click()
    downloads.set(url, setTimeout(() => { URL.revokeObjectURL(url); downloads.delete(url) }, 1000))
  })
  if (draft) {
    sample.value = draft.example
    restore()
    loadScenario(draft.scenario)
    find<HTMLInputElement>("[data-url]").value = draft.url
    importedUrl = draft.importedUrl
    updateUrl()
    if (importedUrl) find('[data-url-note]').textContent = `已导入 ${new URL(importedUrl).hostname}`
    if (draft.urlMode) find<HTMLButtonElement>('[data-input-mode="url"]').click()
    updateCode(); updateLines(); updateDirty()
  }
  return { element, run, draft: (): PlaygroundDraft => ({ scenario: { ...scenario, request: request() }, example: sample.value,
    url: find<HTMLInputElement>("[data-url]").value, urlMode: !find("[data-url-form]").hidden, importedUrl }), destroy: () => {
    disposed = true
    revision++
    active?.abort("离开示例")
    importing?.abort("离开示例")
    view?.destroy()
    dialog.close()
    resize.disconnect()
    listeners.abort()
    downloads.forEach((timer, url) => { clearTimeout(timer); URL.revokeObjectURL(url) })
    downloads.clear()
  } }
}
