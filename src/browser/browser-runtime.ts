import type { PaginationReport } from "./pagination/paginator.js"
import { paginate } from "./pagination/toc-pagination.js"
import { browserRuntimeKey, type BrowserRuntimeWindow } from "./browser-protocol.js"
import { addTocNavigation } from "./toc-navigation.js"

const decorateView = (report: PaginationReport) => {
  const geometry = report.diagnostics.pageGeometry as {
    width: number
    height: number
    margins: { top: number; right: number; bottom: number; left: number }
    firstPageMargins?: { top: number; right: number; bottom: number; left: number }
  }
  const { width, height, margins, firstPageMargins } = geometry
  const style = document.createElement("style")
  style.dataset.h2pPaginatedView = ""
  style.textContent = `
html, body { min-height: 100%; background: #edf0f4 !important; }
body { padding: 24px !important; }
.h2p-output { display: grid !important; justify-content: center !important; gap: 24px !important; }
.h2p-page {
  width: ${width}mm !important;
  height: ${height}mm !important;
  padding: ${margins.top}mm ${margins.right}mm ${margins.bottom}mm ${margins.left}mm !important;
  box-shadow: 0 2px 16px rgb(23 32 51 / 16%) !important;
}
${firstPageMargins ? `.h2p-page[data-page-number="1"] {
  width: ${width}mm !important;
  height: ${height}mm !important;
  padding: ${firstPageMargins.top}mm ${firstPageMargins.right}mm ${firstPageMargins.bottom}mm ${firstPageMargins.left}mm !important;
}` : ""}
@media (max-width: 720px) { body { padding: 12px !important; } .h2p-output { gap: 12px !important; } }
`
  document.head.append(style)
}

const runtimeWindow = globalThis as typeof globalThis & BrowserRuntimeWindow
runtimeWindow[browserRuntimeKey] = Object.freeze({
  render: async (request) => {
    const report = await paginate(request)
    decorateView(report)
    if (report.toc) addTocNavigation(report.toc.entries)
    return report
  }
})
