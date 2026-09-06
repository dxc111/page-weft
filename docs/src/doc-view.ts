import { marked } from "marked"
import { guides } from "./guides.js"

export const createDocView = (id: string) => {
  const guide = guides.find((item) => item.id === id) ?? guides[0]
  const element = document.createElement("div")
  element.className = "docs-layout"
  element.innerHTML = `<aside class="docs-sidebar" aria-label="文档目录"><div class="docs-workspace"><i class="site-mark" aria-hidden="true"></i><span>Pageweft SDK<small>HTML / CSS → PDF</small></span></div><label class="docs-search"><span aria-hidden="true">⌕</span><input type="search" data-search placeholder="搜索文档…" aria-label="搜索文档"><kbd>⌘ K</kbd></label><nav data-doc-nav></nav><p data-search-empty hidden>没有找到相关文档。</p><a class="docs-try" href="#/playground"><span class="docs-try-icon" aria-hidden="true">▶</span><strong>让 HTML 跑起来</strong><span>打开在线体验 ↗</span></a><p class="docs-runtime"><i class="status-led" aria-hidden="true"></i> Browser · Node.js · CLI</p></aside><main class="docs-article"><p class="docs-breadcrumb"></p><article data-article></article><footer class="docs-next"></footer></main><aside class="docs-toc" aria-label="此页内容"><h2>此页内容</h2><nav></nav><a class="docs-toc-try" href="#/playground">在实验台中试试 ↗</a></aside>`
  element.querySelector(".docs-breadcrumb")!.textContent = `${guide.group} / ${guide.title}`
  const navigation = element.querySelector("[data-doc-nav]")!
  let group = ""
  for (const page of guides) {
    if (page.group !== group) {
      const heading = document.createElement("h2")
      heading.textContent = group = page.group
      navigation.append(heading)
    }
    const link = document.createElement("a")
    link.href = `#/docs/${page.id}`
    link.textContent = page.title
    link.dataset.guide = page.id
    if (page.id === guide.id) link.setAttribute("aria-current", "page")
    navigation.append(link)
  }
  const article = element.querySelector<HTMLElement>("[data-article]")!
  // Markdown comes only from checked-in documentation, never from the URL importer.
  article.innerHTML = marked.parse(guide.body, { async: false })
  if (guide.id === "getting-started") {
    const hero = document.createElement("div")
    hero.className = "docs-intro"
    hero.innerHTML = `<div class="docs-intro-copy"><p class="docs-intro-label"><i class="status-led" aria-hidden="true"></i> Pageweft / 开发者文档</p><h1>好的页面，<br>从这里成形。</h1><p>把 HTML 与 CSS 变成可阅读、可打印的文档。先在浏览器中体验，再把同一份代码带回项目。</p><div class="docs-intro-actions"><a class="tactile-primary" href="#/playground">打开实验台 <span aria-hidden="true">↗</span></a><a href="#/docs/getting-started?section=section-2">安装与接入 ↓</a></div></div><a class="docs-device" href="#/playground" aria-label="体验 HTML 排版"><div class="device-top" aria-hidden="true"><span>PAGEWEFT / 01</span><i class="status-led"></i></div><div class="device-screen" aria-hidden="true"><span class="device-source">&lt;article&gt;</span><div class="device-paper"><small>PAGE 001</small><b>Hello,<br>Pageweft.</b><i></i><i></i><i></i><span>HTML → PAGES</span></div></div><div class="device-controls" aria-hidden="true"><span>文档排版引擎<br><small>HTML + CSS</small></span><span class="device-key">▶</span></div></a></div><div class="docs-entry-links"><a href="#/docs/browser"><span aria-hidden="true">&lt;/&gt;</span><div><strong>浏览器预览</strong><small>嵌入分页 DOM</small></div><b aria-hidden="true">↗</b></a><a href="#/docs/node"><span aria-hidden="true">&gt;_</span><div><strong>Node.js / CLI</strong><small>生成 PDF 文件</small></div><b aria-hidden="true">↗</b></a></div>`
    article.querySelector("h1")?.remove()
    article.prepend(hero)
  }
  const toc = element.querySelector(".docs-toc nav")!
  article.querySelectorAll("h2, h3").forEach((heading, index) => {
    heading.id = `section-${index + 1}`
    const link = document.createElement("a")
    link.href = `#/docs/${guide.id}?section=${heading.id}`
    link.textContent = heading.textContent
    if (heading.tagName === "H3") link.className = "docs-toc-child"
    toc.append(link)
  })
  article.querySelectorAll("pre").forEach((pre) => {
    const value = pre.querySelector("code")?.textContent ?? pre.textContent ?? ""
    const button = document.createElement("button")
    const language = pre.querySelector("code")?.className.replace("language-", "") || "code"
    pre.dataset.language = language === "ts" ? "TypeScript" : language === "js" ? "JavaScript" : language === "bash" ? "Terminal" : language.toUpperCase()
    button.type = "button"
    button.textContent = "复制"
    button.addEventListener("click", () => {
      void navigator.clipboard.writeText(value).then(() => { button.textContent = "已复制" }, () => {
        const range = document.createRange()
        range.selectNodeContents(pre.querySelector("code") ?? pre)
        window.getSelection()?.removeAllRanges()
        window.getSelection()?.addRange(range)
        button.textContent = "已选中，请复制"
      })
    })
    pre.append(button)
  })
  const next = guides[(guides.indexOf(guide) + 1) % guides.length]!
  element.querySelector(".docs-next")!.innerHTML = `<a href="#/docs/${next.id}">继续阅读：${next.title} →</a>`
  element.querySelector<HTMLInputElement>("[data-search]")!.addEventListener("input", (event) => {
    const query = (event.target as HTMLInputElement).value.trim().toLocaleLowerCase()
    let count = 0
    navigation.querySelectorAll<HTMLAnchorElement>("a").forEach((link, index) => {
      const page = guides[index]!
      link.hidden = !`${page.title} ${page.body}`.toLocaleLowerCase().includes(query)
      if (!link.hidden) count++
    })
    element.querySelector<HTMLElement>("[data-search-empty]")!.hidden = count > 0
  })
  return { element, title: guide.title }
}
