import type { Meta, StoryObj } from "@storybook/html"

type ExampleArgs = {
  title: string
  format: "A4" | "Letter" | "Legal"
  marginMm: number
  content: "article" | "table" | "footnotes"
  printBackground: boolean
}

const article = `
  <p class="eyebrow">LONG ARTICLE</p>
  <h1>长文档分页从稳定输入开始</h1>
  <p class="lead">标题、正文、列表和强调内容组成最小的长文验收样稿。</p>
  <h2>第一节</h2>
  <p>分页器在打印媒体下读取真实行盒，按 grapheme 安全断点切分文本，并保留段落的阅读顺序。</p>
  <p>连续正文用于观察纸张比例、页边距和打印背景设置，而不是伪造最终 PDF 的断页结果。</p>
  <ol><li>固定输入</li><li>真实 Chrome 测量</li><li>PDF 报告验收</li></ol>`

const table = `
  <p class="eyebrow">TABLE FIXTURE</p>
  <h1>跨页表格样稿</h1>
  <table><thead><tr><th>能力</th><th>验收重点</th></tr></thead><tbody>
    <tr><td>表头</td><td>跨页后重复 thead</td></tr>
    <tr><td>行组</td><td>rowspan 相关行不可被错误拆散</td></tr>
    <tr><td>列宽</td><td>延续片保持原表格列宽</td></tr>
    <tr><td>表尾</td><td>tfoot 只出现在最终片段</td></tr>
  </tbody></table>`

const footnotes = `
  <p class="eyebrow">FOOTNOTE FIXTURE</p>
  <h1>正文与脚注联合试排</h1>
  <p>脚注不是页面底部的绝对定位装饰，而是和正文共享页面高度的分页内容。<sup>1</sup></p>
  <blockquote>line、block 与 auto policy 会改变正文移动策略，必须通过真实渲染报告验证。</blockquote>
  <hr><p class="footnote"><b>1.</b> Storybook 展示输入语义；实际断页由 Chrome smoke 测试负责。</p>`

const render = ({ title, format, marginMm, content, printBackground }: ExampleArgs) => {
  const root = document.createElement("main")
  root.className = "docs-example"
  root.innerHTML = `
    <header class="docs-example__header">
      <div><span>INPUT FIXTURE</span><h2>${title}</h2></div>
      <dl><div><dt>纸张</dt><dd>${format}</dd></div><div><dt>页边距</dt><dd>${marginMm} mm</dd></div></dl>
    </header>
    <section class="docs-paper docs-paper--${format.toLowerCase()}" style="--margin: ${marginMm / 3.5}px">
      <article class="docs-content ${printBackground ? "docs-content--background" : ""}">
        ${{ article, table, footnotes }[content]}
      </article>
    </section>
    <p class="docs-example__note">此处浏览输入样稿；精确分页、页数与溢出由真实 Chrome/PDF 测试判定。</p>`
  return root
}

const meta = {
  title: "分页内核/验收样稿",
  render,
  args: {
    title: "长文章",
    format: "A4",
    marginMm: 14,
    content: "article",
    printBackground: true
  },
  argTypes: {
    format: { control: "select", options: ["A4", "Letter", "Legal"] },
    marginMm: { control: { type: "range", min: 0, max: 50, step: 1 } },
    content: { control: "select", options: ["article", "table", "footnotes"] }
  },
  parameters: {
    docs: {
      description: {
        component: "集中维护分页输入样稿与请求参数；Storybook 负责可浏览文档，Chrome smoke 负责真实分页验收。"
      }
    }
  }
} satisfies Meta<ExampleArgs>

export default meta
type Story = StoryObj<ExampleArgs>

export const LongArticle: Story = {}

export const RepeatingTable: Story = {
  args: { title: "跨页表格", content: "table", format: "Letter", marginMm: 12 }
}

export const PageFootnotes: Story = {
  args: { title: "页面脚注", content: "footnotes", marginMm: 16 }
}
