import { TocError, type TocEntry, type TocOptions } from "../../toc.js"
import type { PageLabel } from "../../page-numbering.js"

type Entry = Omit<TocEntry, "children"> & { children: Entry[] }
const directorySelector = '[data-pageweft-toc], nav[role~="doc-toc"]'

export const tocStyles = `
:where([data-pageweft-toc]) { break-after: page; }
:where([data-pageweft-toc] ol) { list-style: none; padding-left: 1.25em; }
:where([data-pageweft-toc] > ol) { padding-left: 0; }
:where([data-pageweft-toc] li) { margin: .4em 0; }
:where([data-pageweft-toc] a) { display: flex; align-items: baseline; gap: .5em; color: inherit; text-decoration: none; break-inside: avoid; }
:where([data-pageweft-toc-label]) { min-width: 0; overflow-wrap: anywhere; }
:where([data-pageweft-toc-leader]) { flex: 1; min-width: 1em; border-bottom: 1px dotted; }
:where([data-pageweft-page-number]) { flex: none; font-variant-numeric: tabular-nums; }
:where([data-pageweft-toc-title]) { font-size: 1.5em; font-weight: bold; }
`

const isVisible = (element: HTMLElement, source: HTMLElement) => {
  if (element.closest('[hidden], [aria-hidden="true"], [data-pageweft-toc-exclude]')) return false
  for (let node: HTMLElement | null = element; node && node !== source; node = node.parentElement) {
    const style = getComputedStyle(node)
    if (style.display === "none" || style.visibility !== "visible" || style.contentVisibility === "hidden") return false
  }
  return true
}

const treeFrom = (items: Entry[]): Entry[] => {
  const roots: Entry[] = []
  const stack: Entry[] = []
  for (const item of items) {
    while (stack.length && stack.at(-1)!.level >= item.level) stack.pop()
    ;(stack.at(-1)?.children ?? roots).push(item)
    stack.push(item)
  }
  return roots
}

const entry = (id: string, title: string, level: number): Entry => ({
  id, title: title.replace(/\s+/g, " ").trim(), level, page: 0, pageLabel: "0", children: []
})

const pageSlot = (link: HTMLAnchorElement, id: string) => {
  const slot = link.querySelector<HTMLElement>("[data-pageweft-page-number]") ?? document.createElement("span")
  slot.dataset.pageweftPageNumber = id
  slot.textContent = "0"
  if (!slot.parentNode) link.append(slot)
}

const createList = (items: ReadonlyArray<TocEntry>): HTMLOListElement => {
  const list = document.createElement("ol")
  for (const item of items) {
    const row = document.createElement("li")
    const link = document.createElement("a")
    link.href = `#${encodeURIComponent(item.id)}`
    const label = document.createElement("span")
    label.dataset.pageweftTocLabel = ""
    label.textContent = item.title
    const leader = document.createElement("span")
    leader.dataset.pageweftTocLeader = ""
    leader.setAttribute("aria-hidden", "true")
    link.append(label, leader)
    pageSlot(link, item.id)
    row.append(link)
    if (item.children.length) row.append(createList(item.children))
    list.append(row)
  }
  return list
}

export const prepareToc = (source: HTMLElement, options: TocOptions, visible = true): ReadonlyArray<TocEntry> => {
  // The measurement root is normally hidden. Keep it offscreen while evaluating author visibility.
  source.style.setProperty("visibility", "visible", "important")
  try {
    const ids = new Map<string, HTMLElement>()
    for (const node of source.querySelectorAll<HTMLElement>("[id]")) {
      if (!node.id) continue
      if (ids.has(node.id)) throw new TocError("TOC_INVALID_INPUT", `重复的目标 ID：${node.id}`)
      ids.set(node.id, node)
    }
    const collect = () => {
      let serial = 1
      return treeFrom([...source.querySelectorAll<HTMLElement>(options.selector ?? (visible ? "h1,h2,h3" : "h1,h2,h3,h4,h5,h6"))]
        .filter((node) => !node.closest(`${directorySelector}, [data-pageweft-annotation]`) && isVisible(node, source))
        .map((node) => {
          if (!node.id) {
            while (ids.has(`pageweft-heading-${serial}`)) serial++
            node.id = `pageweft-heading-${serial++}`
            ids.set(node.id, node)
          }
          const headingLevel = /^H[1-6]$/.test(node.tagName) ? Number(node.tagName[1]) : 1
          const level = options.levelAttribute ? Number(node.getAttribute(options.levelAttribute)) : headingLevel
          if (!Number.isSafeInteger(level) || level < 1) throw new TocError("TOC_INVALID_INPUT", `无效的标题层级：${node.id}`)
          const title = options.titleAttribute ? node.getAttribute(options.titleAttribute) : node.textContent
          if (title === null) throw new TocError("TOC_INVALID_INPUT", `标题缺少属性 ${options.titleAttribute}：${node.id}`)
          return entry(node.id, title ?? "", level)
        }))
    }
    if (!visible) return collect()
    const containers = source.querySelectorAll<HTMLElement>(options.container ?? directorySelector)
    if (containers.length > 1 || (options.container && !containers.length)) {
      throw new TocError("TOC_INVALID_INPUT", "目录容器必须恰好匹配一个元素")
    }
    let container = containers[0]
    const generatedContainer = !container
    if (!container) {
      container = document.createElement("nav")
      source.prepend(container)
    }
    container.dataset.pageweftToc = ""
    container.setAttribute("role", "doc-toc")
    if (!isVisible(container, source)) throw new TocError("TOC_INVALID_INPUT", "目录容器不可见")
    const links = [...container.querySelectorAll<HTMLAnchorElement>("a[href]")]
    if (links.length) {
      const items = links.filter((link) => isVisible(link, source)).map((link) => {
        const href = link.getAttribute("href")!
        if (!href.startsWith("#") || href.length < 2) throw new TocError("TOC_INVALID_INPUT", "目录仅支持当前文档的 #ID 链接")
        const id = decodeURIComponent(href.slice(1))
        const target = ids.get(id)
        if (!target || container.contains(target) || !isVisible(target, source)) {
          throw new TocError("TOC_MISSING_TARGET", `目录目标不存在或不可见：${id}`)
        }
        const label = link.cloneNode(true) as HTMLElement
        label.querySelectorAll("[data-pageweft-page-number]").forEach((node) => node.remove())
        let level = 0
        for (let node = link.parentElement; node && node !== container; node = node.parentElement) {
          if (node.matches("ol,ul")) level++
        }
        pageSlot(link, id)
        return entry(id, label.textContent ?? "", Math.max(1, level))
      })
      return treeFrom(items)
    }
    const entries = collect()
    if (!entries.length && generatedContainer) {
      container.remove()
      return entries
    }
    if (!container.textContent?.trim()) {
      const title = document.createElement("p")
      title.dataset.pageweftTocTitle = ""
      title.textContent = options.title ?? "目录"
      container.append(title)
    }
    container.append(createList(entries))
    return entries
  } catch (error) {
    if (error instanceof TocError) throw error
    throw new TocError("TOC_INVALID_INPUT", error instanceof Error ? error.message : String(error))
  } finally {
    source.style.removeProperty("visibility")
  }
}

export const fillTocPages = (source: HTMLElement, pages: ReadonlyMap<string, number>, labels?: ReadonlyArray<PageLabel>) => {
  for (const slot of source.querySelectorAll<HTMLElement>("[data-pageweft-page-number]")) {
    const page = pages.get(slot.dataset.pageweftPageNumber!) ?? 0
    slot.textContent = labels?.[page - 1]?.label ?? String(page)
  }
}
