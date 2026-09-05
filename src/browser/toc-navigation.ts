import type { TocEntry } from "../toc.js"

export const addTocNavigation = (entries: ReadonlyArray<TocEntry>) => {
  if (!entries.length) return
  const panel = document.createElement("details")
  panel.dataset.pageweftNavigation = ""
  panel.open = true
  const summary = document.createElement("summary")
  summary.textContent = "目录"
  const nav = document.createElement("nav")
  nav.setAttribute("aria-label", "文档目录")
  const list = (items: ReadonlyArray<TocEntry>) => {
    const result = document.createElement("ol")
    for (const item of items) {
      const row = document.createElement("li")
      const link = document.createElement("a")
      link.href = `#${encodeURIComponent(item.id)}`
      link.textContent = `${item.title} · ${item.pageLabel}`
      link.addEventListener("click", (event) => {
        event.preventDefault()
        document.getElementById(item.id)?.scrollIntoView({ block: "start" })
      })
      row.append(link)
      if (item.children.length) row.append(list(item.children))
      result.append(row)
    }
    return result
  }
  nav.append(list(entries))
  panel.append(summary, nav)
  document.body.prepend(panel)
  const style = document.createElement("style")
  style.textContent = `
[data-pageweft-navigation] { position: sticky; top: 0; z-index: 10; max-height: 40vh; overflow: auto; padding: 12px; margin-bottom: 16px; background: white; color: #172033; font: 14px/1.5 system-ui,sans-serif; border: 1px solid #d9dfe8; }
[data-pageweft-navigation] summary { cursor: pointer; font-weight: bold; }
[data-pageweft-navigation] ol { list-style: none; margin: 0; padding-left: 16px; }
[data-pageweft-navigation] nav > ol { padding-left: 0; }
[data-pageweft-navigation] a { display: block; padding: 6px 0; color: inherit; overflow-wrap: anywhere; }
@media (min-width: 1200px) {
  body:has([data-pageweft-navigation]) { padding-left: 256px !important; }
  [data-pageweft-navigation] { position: fixed; left: 16px; top: 24px; width: 208px; max-height: calc(100vh - 72px); }
}
@media print { [data-pageweft-navigation] { display: none; } }
`
  document.head.append(style)
}
