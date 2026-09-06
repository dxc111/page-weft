import { createPlayground } from "./playground/view.js"
import { createDocView } from "./doc-view.js"
import "./site.css"

const root = document.querySelector<HTMLDivElement>("#app")!
// Keep documentation routes available while their public entry points are hidden.
root.innerHTML = `<header class="site-header"><a class="site-brand" href="#/playground"><i class="site-mark" aria-hidden="true"></i>pageweft</a><nav aria-label="站点导航"><a href="#/playground" data-nav="playground">在线体验</a><a href="#/docs/getting-started" data-nav="docs" hidden>开发者文档</a></nav><a class="site-download" hidden href="#/docs/getting-started?section=section-2">安装 SDK <span aria-hidden="true">↗</span></a></header><div data-outlet></div>`
const outlet = root.querySelector<HTMLElement>("[data-outlet]")!
let playground: ReturnType<typeof createPlayground> | undefined
let draft: ReturnType<ReturnType<typeof createPlayground>["draft"]> | undefined
let route = ""
const navigate = () => {
  const url = new URL(location.hash.slice(1) || "/playground", "https://pageweft.invalid")
  if (url.pathname !== route) {
    route = url.pathname
    if (playground) { draft = playground.draft(); playground.destroy() }
    playground = undefined
    const isPlayground = route === "/playground"
    root.dataset.page = isPlayground ? "playground" : "docs"
    root.querySelectorAll<HTMLAnchorElement>("[data-nav]").forEach((link) => {
      if (link.dataset.nav === root.dataset.page) link.setAttribute("aria-current", "page")
      else link.removeAttribute("aria-current")
    })
    if (isPlayground) {
      playground = createPlayground(draft)
      outlet.replaceChildren(playground.element)
      document.title = "HTML 文档排版与预览 · Pageweft"
      void playground.run()
    } else {
      const view = createDocView(route.split("/")[2] ?? "getting-started")
      outlet.replaceChildren(view.element)
      document.title = `${view.title} · Pageweft Docs`
    }
    window.scrollTo(0, 0)
  }
  const section = url.searchParams.get("section")
  if (section) document.getElementById(section)?.scrollIntoView({ block: "start" })
}
addEventListener("hashchange", navigate)
addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
    const search = root.querySelector<HTMLInputElement>("[data-search]")
    if (search) { event.preventDefault(); search.focus() }
  }
})
navigate()
