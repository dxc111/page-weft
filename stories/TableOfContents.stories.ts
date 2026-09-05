import type { Meta, StoryObj } from "@storybook/html"
import { PaginatedView } from "../src/browser/paginated-view.js"

type Args = { chapters: number; authored: boolean }

const render = ({ chapters, authored }: Args) => {
  const root = document.createElement("main")
  root.className = "docs-example"
  root.innerHTML = `<header class="docs-example__header"><div><span>TABLE OF CONTENTS</span><h2>目录与页内导航</h2></div><p data-status>正在分页…</p></header><section data-preview></section>`
  const status = root.querySelector<HTMLElement>("[data-status]")!
  const sections = Array.from({ length: chapters }, (_, index) => `<section>
    <h1 id="chapter-${index}">第 ${index + 1} 章 · 文档排版</h1>
    <p>目录从标题生成，实际页码在分页稳定后回填；左侧导航和正文目录指向相同目标。</p>
    <h2 id="detail-${index}">排版细节与长标题：字体、图片、表格以及跨页后的阅读顺序</h2>
    <p>嵌套标题成为子目录。重复的标题文字允许存在，每个跳转目标使用独立 ID。</p>
  </section>`).join("")
  const directory = authored ? `<nav role="doc-toc"><p>精选章节</p><ol>
    <li><a href="#chapter-0">从第一章开始</a><ol><li><a href="#detail-0">先看排版细节</a></li></ol></li>
    <li><a href="#chapter-${chapters - 1}">跳到最后一章</a></li>
  </ol></nav>` : "<nav data-pageweft-toc></nav>"
  const view = new PaginatedView(root.querySelector<HTMLElement>("[data-preview]")!)
  void view.render({
    source: `<div class="cover"><h1 data-pageweft-toc-exclude>Pageweft 目录样稿</h1><p>封面后插入目录</p></div>${directory}${sections}`,
    css: "body{font:15px/1.65 system-ui,sans-serif;color:#172033}h1{color:#2457a6}.cover,section{break-after:page}",
    format: "A4", landscape: false, marginMm: 18, oversizeMode: "scale",
    toc: { title: "章节目录" }
  }).then(
    (result) => { status.textContent = `完成 · ${result.pageCount} 页 · ${result.report.toc!.passes} 轮排版` },
    (error: unknown) => { status.textContent = error instanceof Error ? error.message : String(error) }
  )
  return root
}

const meta = {
  title: "功能/目录与导航",
  render,
  args: { chapters: 12, authored: false },
  argTypes: {
    chapters: { control: { type: "range", min: 2, max: 100, step: 1 } },
    authored: { control: "boolean" }
  },
  parameters: { docs: { description: { component: "toc: true 从 h1–h3 生成目录；已有 doc-toc 则保留作者的标题、顺序和层级。页码为包含封面和目录的物理页号；Node/CLI 导出同时生成 PDF 书签。" } } }
} satisfies Meta<Args>

export default meta
type Story = StoryObj<Args>
export const Automatic: Story = {}
export const Authored: Story = { args: { authored: true } }
