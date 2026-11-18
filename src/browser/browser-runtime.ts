import { paginate } from "./pagination/toc-pagination.js"
import { browserRuntimeKey, type BrowserRuntimeWindow } from "./browser-protocol.js"
import { applyPageTemplate } from "./page-template.js"
import { cooperativeScheduler } from "./pagination/layout-run.js"
import { RenderUpdates } from "./render-updates.js"

const decorateView = () => {
  const style = document.createElement("style")
  style.dataset.h2pPaginatedView = ""
  style.textContent = `
html, body { width: 100% !important; min-width: 0 !important; max-width: none !important; box-sizing: border-box !important; background: #edf0f4 !important; }
body { padding: 24px !important; }
.h2p-output { display: grid !important; justify-content: safe center !important; justify-items: center !important; gap: 24px !important; }
.h2p-page {
  background: var(--h2p-background, white) !important;
  width: var(--h2p-width) !important;
  height: var(--h2p-height) !important;
  padding: var(--h2p-margin-top) var(--h2p-margin-right) var(--h2p-margin-bottom) var(--h2p-margin-left) !important;
  box-shadow: 0 2px 16px rgb(23 32 51 / 16%) !important;
}
@media (max-width: 720px) { body { padding: 12px !important; } .h2p-output { gap: 12px !important; } }
`
  document.head.append(style)
}

const runtimeWindow = globalThis as typeof globalThis & BrowserRuntimeWindow
runtimeWindow[browserRuntimeKey] = Object.freeze({
  render: async (request, yieldControl, extensions, onUpdate) => {
    const events = new RenderUpdates(onUpdate)
    try {
      const scheduler = cooperativeScheduler(yieldControl ? { yieldControl } : {})
      const report = await applyPageTemplate(request, await paginate(request, { scheduler, events, ...(extensions ? { extensions } : {}) }), events)
      decorateView()
      for (const link of document.querySelectorAll<HTMLAnchorElement>(".h2p-output [data-pageweft-toc] a[href^='#']")) {
        link.addEventListener("click", (event) => {
          event.preventDefault()
          document.getElementById(decodeURIComponent(link.hash.slice(1)))?.scrollIntoView({ block: "start" })
        })
      }
      return report
    } finally { await events.flush() }
  }
})
