import type { Meta, StoryObj } from "@storybook/html"
import { PaginatedView } from "../src/browser/paginated-view.js"

type Args = {
  paragraphs: number
  format: "A4" | "Letter"
  marginMm: number
}

const render = ({ paragraphs, format, marginMm }: Args) => {
  const root = document.createElement("main")
  root.className = "docs-example"
  root.innerHTML = `
    <header class="docs-example__header">
      <div><span>REAL BROWSER VIEW</span><h2>宿主浏览器分页</h2></div>
      <p data-status>正在分页…</p>
    </header>
    <section data-preview></section>`
  const preview = root.querySelector<HTMLElement>("[data-preview]")!
  const status = root.querySelector<HTMLElement>("[data-status]")!
  const body = Array.from({ length: paragraphs }, (_, index) =>
    `<p><strong>${index + 1}.</strong> Storybook 中的真实 PaginatedView 页面，用于检查 DOM 分页、纸张和边距。</p>`
  ).join("")
  const view = new PaginatedView(preview, { title: "Storybook PaginatedView" })
  void view.render({
    source: `<article><h1>独立浏览器预览</h1>${body}</article>`,
    css: "body{font:15px/1.65 system-ui,sans-serif;color:#172033} h1{color:#2457a6}",
    format,
    landscape: false,
    marginMm,
    oversizeMode: "scale"
  }).then(
    (result) => { status.textContent = `完成 · ${result.pageCount} 页` },
    (error: unknown) => { status.textContent = error instanceof Error ? error.message : String(error) }
  )
  return root
}

const meta = {
  title: "接口/PaginatedView 实际预览",
  render,
  args: { paragraphs: 45, format: "A4", marginMm: 14 },
  argTypes: {
    paragraphs: { control: { type: "range", min: 5, max: 120, step: 5 } },
    format: { control: "select", options: ["A4", "Letter"] },
    marginMm: { control: { type: "range", min: 0, max: 30, step: 1 } }
  },
  parameters: {
    docs: { description: { component: "Storybook 直接调用 PaginatedView；不发送 HTTP 渲染请求。" } }
  }
} satisfies Meta<Args>

export default meta
type Story = StoryObj<Args>

export const Interactive: Story = {}
