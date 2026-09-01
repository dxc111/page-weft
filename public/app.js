const $ = (selector) => document.querySelector(selector)

const elements = {
  html: $("#html"),
  css: $("#css"),
  format: $("#format"),
  margin: $("#margin"),
  oversize: $("#oversize"),
  landscape: $("#landscape"),
  background: $("#background"),
  engines: $("#engine-options"),
  note: $("#engine-note"),
  render: $("#render"),
  reset: $("#reset"),
  status: $("#status"),
  stage: $("#preview-stage"),
  frame: $("#pdf-frame"),
  download: $("#download"),
  htmlCount: $("#html-count"),
  cssCount: $("#css-count")
}

let example
let capabilities = []
let pdfUrl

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
  elements.margin.value = example.marginMm
  elements.landscape.checked = example.landscape
  elements.background.checked = example.printBackground
  elements.oversize.value = example.oversizeMode
  updateCounts()
  elements.status.className = ""
  elements.status.textContent = "示例已恢复"
}

const requestBody = () => ({
  html: elements.html.value,
  css: elements.css.value,
  format: elements.format.value,
  landscape: elements.landscape.checked,
  printBackground: elements.background.checked,
  marginMm: Number(elements.margin.value),
  oversizeMode: elements.oversize.value
})

const showPdf = (blob, report, elapsed) => {
  if (pdfUrl) URL.revokeObjectURL(pdfUrl)
  pdfUrl = URL.createObjectURL(blob)
  elements.frame.src = pdfUrl
  elements.stage.classList.remove("empty")
  elements.download.href = pdfUrl
  elements.download.download = "document.pdf"
  elements.download.classList.remove("disabled")
  elements.download.setAttribute("aria-disabled", "false")
  const size = (blob.size / 1024).toFixed(1)
  elements.status.textContent = `完成 · ${report.pageCount ?? "?"} 页 · ${size} KiB · ${(elapsed / 1000).toFixed(1)} s`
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
  elements.status.textContent = "正在分页并生成 PDF…"

  try {
    const response = await fetch("/api/render", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(requestBody())
    })
    if (!response.ok) {
      const payload = await response.json().catch(() => ({ error: response.statusText }))
      throw new Error(payload.error ?? "生成失败")
    }
    const encodedReport = response.headers.get("x-html2pdf-report")
    const report = encodedReport ? JSON.parse(decodeURIComponent(encodedReport)) : {}
    showPdf(await response.blob(), report, performance.now() - started)
  } catch (error) {
    elements.status.className = "error"
    elements.status.textContent = error instanceof Error ? error.message : String(error)
  } finally {
    elements.render.disabled = false
  }
}

const start = async () => {
  try {
    const [exampleResponse, capabilitiesResponse] = await Promise.all([
      fetch("/api/example"),
      fetch("/api/capabilities")
    ])
    if (!exampleResponse.ok || !capabilitiesResponse.ok) throw new Error("服务初始化失败")
    example = await exampleResponse.json()
    capabilities = await capabilitiesResponse.json()
    renderEngineOptions()
    applyExample()
  } catch (error) {
    elements.status.className = "error"
    elements.status.textContent = error instanceof Error ? error.message : String(error)
  }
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
window.addEventListener("beforeunload", () => pdfUrl && URL.revokeObjectURL(pdfUrl))

start()
