// Static browser studio entry; bundled to dist/public/app.js.
import type { RenderRequest } from "../contract.js"
import { exampleRequest, paginationCapabilities } from "../studio-data.js"
import { PaginatedView } from "./paginated-view.js"

type Capability = Readonly<{ label: string; description: string }>
type RenderReport = Readonly<{ pageCount?: number; warnings?: ReadonlyArray<string> }>

const required = <ElementType extends Element>(selector: string) => {
  const element = document.querySelector<ElementType>(selector)
  if (!element) throw new Error(`页面缺少必需元素：${selector}`)
  return element
}

const elements = {
  html: required<HTMLTextAreaElement>("#html"),
  css: required<HTMLTextAreaElement>("#css"),
  format: required<HTMLSelectElement>("#format"),
  margin: required<HTMLInputElement>("#margin"),
  oversize: required<HTMLSelectElement>("#oversize"),
  landscape: required<HTMLInputElement>("#landscape"),
  background: required<HTMLInputElement>("#background"),
  toc: required<HTMLInputElement>("#toc"),
  engines: required<HTMLElement>("#engine-options"),
  note: required<HTMLElement>("#engine-note"),
  render: required<HTMLButtonElement>("#render"),
  reset: required<HTMLButtonElement>("#reset"),
  status: required<HTMLElement>("#status"),
  stage: required<HTMLElement>("#preview-stage"),
  htmlCount: required<HTMLElement>("#html-count"),
  cssCount: required<HTMLElement>("#css-count")
}

const example: RenderRequest = exampleRequest
const capabilities: ReadonlyArray<Capability> = paginationCapabilities
const preview = new PaginatedView(elements.stage, { title: "HTML 分页预览" })

const updateCounts = () => {
  elements.htmlCount.textContent = `${elements.html.value.length.toLocaleString()} 字符`
  elements.cssCount.textContent = `${elements.css.value.length.toLocaleString()} 字符`
}

const renderEngineOptions = () => {
  elements.engines.replaceChildren()
  for (const capability of capabilities) {
    const cardRoot = document.createElement("div")
    cardRoot.className = "engine-card"
    const card = document.createElement("span")
    const title = document.createElement("b")
    title.textContent = capability.label
    const detail = document.createElement("small")
    detail.textContent = capability.description
    card.append(title, detail)
    cardRoot.append(card)
    elements.engines.append(cardRoot)
  }
  elements.engines.removeAttribute("aria-busy")
  elements.note.innerHTML = "<b>自研内核：</b>零第三方分页库依赖；Chrome 只负责 CSS 布局测量和最终 PDF 编码。"
}

const applyExample = () => {
  elements.html.value = example.html
  elements.css.value = example.css
  elements.format.value = example.format
  elements.margin.value = String(example.marginMm)
  elements.landscape.checked = example.landscape
  elements.background.checked = example.printBackground
  elements.toc.checked = Boolean(example.toc)
  elements.oversize.value = example.oversizeMode
  updateCounts()
  elements.status.className = ""
  elements.status.textContent = "示例已恢复"
}

const requestBody = () => ({
  html: elements.html.value,
  css: elements.css.value,
  format: elements.format.value as RenderRequest["format"],
  landscape: elements.landscape.checked,
  printBackground: elements.background.checked,
  marginMm: Number(elements.margin.value),
  oversizeMode: elements.oversize.value as RenderRequest["oversizeMode"],
  toc: elements.toc.checked
}) satisfies RenderRequest

const showReport = (report: RenderReport, elapsed: number) => {
  elements.stage.classList.remove("empty")
  elements.status.textContent = `完成 · ${report.pageCount ?? "?"} 页 · ${(elapsed / 1000).toFixed(1)} s${report.warnings?.length ? " · 有提示，请检查内容" : ""}`
  if (report.warnings?.length) {
    elements.note.replaceChildren()
    const title = document.createElement("b")
    title.textContent = "分页报告："
    elements.note.append(title, document.createTextNode(report.warnings.join("；")))
  }
}

const render = async () => {
  const started = performance.now()
  elements.render.disabled = true
  elements.status.className = ""
  elements.status.textContent = "正在浏览器中分页…"
  elements.note.textContent = ""

  try {
    const request = requestBody()
    const result = await preview.render({
      source: request.html,
      css: request.css,
      format: request.format,
      landscape: request.landscape,
      marginMm: request.marginMm,
      oversizeMode: request.oversizeMode,
      toc: request.toc
    }, { onEvent(event) {
      if (event.type === "stage") elements.status.textContent = event.stage === "prepare" ? "正在准备内容…" : "正在排版…"
      if (event.type === "progress") elements.status.textContent = event.currentPage === 0
        ? `正在排版 · 第 ${event.pass} 轮…` : `正在排版 · 第 ${event.pass} 轮 · 第 ${event.currentPage} 页`
      if (event.type === "issue") elements.note.textContent = event.issue.message
    } })
    showReport(result.report, performance.now() - started)
  } catch (error) {
    elements.status.className = "error"
    elements.status.textContent = error instanceof Error ? error.message : String(error)
  } finally {
    elements.render.disabled = false
  }
}

const start = () => {
  renderEngineOptions()
  applyExample()
}

elements.html.addEventListener("input", updateCounts)
elements.css.addEventListener("input", updateCounts)
elements.reset.addEventListener("click", applyExample)
elements.render.addEventListener("click", render)
document.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
    event.preventDefault()
    render()
  }
})
window.addEventListener("beforeunload", () => preview.destroy())

start()
