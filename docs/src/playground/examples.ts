import type { PaginatedViewRequest, RenderOptions } from "../../../src/index.js"
import { electricityExample } from './electricity-example.js'
import { featureExamples } from "./feature-examples.js"
import namedReport from "./samples/named-report.html?raw"
import numberedReport from "./samples/numbered-report.html?raw"
import article from "./samples/moonlight.html?raw"
import book from "./samples/alice.html?raw"
import reference from "./samples/http-status.html?raw"
import annotated from "./samples/lanting.html?raw"
import quote from "./samples/quote.html?raw"
import research from "./samples/research.html?raw"
import interview from "./samples/interview.html?raw"
import reading from "./samples/reading.html?raw"

export type PlaygroundExample = Readonly<{
  id: string
  title: string
  summary: string
  description: string
  category: string
  features: readonly string[]
  request: PaginatedViewRequest & { source: string }
  options?: Omit<RenderOptions, "signal">
  prepareSource?: (source: Document) => void
}>

const css = `body { font: 14px/1.8 system-ui, sans-serif; color: #243c3d; }
h1, h2 { color: #163d38; font-weight: 600; line-height: 1.3; }
h1 { font-size: 34px; margin: 16px 0; }
h2 { font-size: 18px; margin: 24px 0 10px; }
header { border-top: 3px solid #27806c; margin-bottom: 28px; padding-top: 16px; }
.eyebrow { font: 11px/1.5 system-ui, sans-serif; letter-spacing: 2px; color: #397d6e; }
.byline { color: #687b77; font: 12px/1.6 system-ui, sans-serif; }
p { orphans: 3; widows: 3; }
a { color: #267363; text-underline-offset: 3px; }
blockquote { margin: 24px 0; padding: 8px 0 8px 20px; border-left: 2px solid #76a99b; color: #42645c; }
.source { border-top: 1px solid #ccdcd5; padding-top: 14px; margin-top: 28px; font: 11px/1.7 system-ui, sans-serif; color: #687b77; }
table { width: 100%; border-collapse: collapse; font-size: 12px; }
th, td { padding: 8px 10px; border-bottom: 1px solid #d7e2dd; text-align: left; }
th { background: #eaf2ee; color: #255549; font-weight: 600; }
tbody tr:nth-child(even) { background: #f6f9f7; }
.literary { font-family: "Songti SC", "Noto Serif CJK SC", serif; font-size: 16px; line-height: 2; }
.literary h1 { font-size: 42px; letter-spacing: 4px; }
.literary > p { text-indent: 2em; margin: 18px 0; }
.note { float: footnote; font-size: 11px; line-height: 1.65; text-indent: 0; }
@page { @bottom-center { content: counter(page); font-size: 10px; color: #687b77; } }`

export const playgroundExamples: ReadonlyArray<PlaygroundExample> = [
  {
    id: "article", title: "荷塘月色", summary: "中文散文 · 朱自清",
    category: "阅读与出版", features: ["中文", "段落", "孤行控制", "引文"],
    description: "朱自清的散文原作，体验中文段落、引文与阅读版式。",
    request: { source: article, css, marginMm: 22 }
  },
  {
    id: "named-pages", title: "报告的命名页面", summary: "封面 · 正文 · 横向附录",
    category: "阅读与出版", features: ["命名页面", "混合纸张", "左右页", "page", "@page", "页边距"],
    description: "用 page 和 @page 为封面、正文及横向表格指定不同纸张与边距。表格自动续页，结束后恢复正文；目录、页脚与 PDF 使用相同页码。",
    request: {
      source: namedReport,
      css: `${css}
@page { size: A5; margin: 18mm; }
@page cover { margin: 28mm 16mm; }
@page body:left { margin-left: 16mm; margin-right: 22mm; }
@page body:right { margin-left: 22mm; margin-right: 16mm; }
@page wide { size: A4 landscape; margin: 16mm; }
.report-cover { page: cover; padding-top: 50px; }
.report-body { page: body; }
.report-wide { page: wide; }
.report-wide h2 { margin-top: 0; }
table { font-size: 13px; }
[data-pageweft-footer] { justify-content: center; color: #687b77; }`,
      format: "A5", marginMm: 18, toc: { container: "#contents" },
      sections: [{ from: "#cover", numbering: false, pageTemplate: { footer: "" } },
        { from: "#contents", numbering: { style: "lower-roman", start: 1 } },
        { from: "#body", numbering: { start: 1 } }],
      pageTemplate: { footer: '<span data-pageweft-page></span>' }
    }
  },
  {
    id: "numbering", title: "调研报告的分节页码", summary: "封面不编号 · 目录罗马数字 · 正文从 1 开始",
    category: "阅读与出版", features: ["分节", "页标签", "页码重置", "罗马数字", "附录前缀", "目录"],
    description: "封面、目录、正文与附录独立编号；目录跟随目标页标签，附录显示 A-1。接入代码包含完整分节配置。",
    request: {
      source: numberedReport,
      css: `${css}
#report-cover { text-align: center; padding-top: 90px; }
.chapter { break-before: page; }
[data-pageweft-footer] { justify-content: center; color: #687b77; }`,
      format: "A5", marginMm: 20, toc: { container: "#report-toc" },
      numbering: { start: 1 },
      sections: [
        { from: "#report-cover", numbering: false, pageTemplate: { footer: "" } },
        { from: "#report-toc", numbering: { style: "lower-roman", start: 1 } },
        { from: "#report-body", numbering: { start: 1 } },
        { from: "#report-appendix", numbering: { start: 1, prefix: "A-" } }
      ],
      pageTemplate: { footer: '<span data-pageweft-page></span>' }
    }
  },
  {
    id: "toc", title: "爱丽丝梦游仙境", summary: "英文书籍 · 封面与目录",
    category: "阅读与出版", features: ["英文", "自动目录", "书签", "链接", "章节分页"],
    description: "英文原作前三章节选，包含封面、可点击目录与章节导航。",
    request: { source: book, css: `${css}
.book { font: 16px/1.8 Georgia, serif; }
.book h1 { font-size: 32px; font-weight: 400; }
.cover { text-align: center; padding: 64px 28px 40px; border: 1px solid #92b5a8; break-after: page; }
.cover h1 { font-size: 48px; line-height: 1.2; margin: 48px 0 24px; }
.cover .book-author { font-size: 20px; }
.cover-mark { font-size: 100px; line-height: 1; color: #397d6e; margin: 48px 0; }
.book section + section { break-before: page; }
.book section > p { margin: 16px 0; }
.excerpt-end { color: #687b77; text-align: center; }`, toc: true, marginMm: 22 }
  },
  electricityExample,
  {
    id: "table", title: "HTTP 状态码速查", summary: "技术参考 · IANA 数据",
    category: "业务文档", features: ["长表格", "重复表头", "外部链接"],
    description: "真实状态码与规范链接，查阅长表并观察连续表头。",
    request: { source: reference, css, marginMm: 18 }
  },
  {
    id: "footnotes", title: "兰亭集序", summary: "古文阅读 · 词语脚注",
    category: "阅读与出版", features: ["脚注", "float: footnote", "中文"],
    description: "王羲之原文与独立编写的词语注释，正文与页下注释对应。",
    request: { source: annotated, css, marginMm: 22 }
  },
  {
    id: "invoice", title: "品牌网站报价单", summary: "商务文档 · 演示数据",
    category: "业务文档", features: ["费用明细", "数字对齐", "表格"],
    description: "包含服务明细、费用合计与交付计划的商务文档。",
    request: { source: quote, css: `${css}
.quote header { margin-bottom: 20px; }
.quote h1 { font-size: 32px; }
.parties td { width: 50%; padding: 14px 10px; background: #f0f5f2; }
.parties small { color: #687b77; }
.amount { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.quote-total { text-align: right; margin: 20px 0; }
.quote-total strong { display: inline-block; color: #176b54; font-size: 28px; margin-left: 24px; }
.quote-total small { display: block; color: #687b77; }`, marginMm: 20 }
  },
  {
    id: "research", title: "阅读空间研究", summary: "项目报告 · 封面与品牌页眉",
    category: "业务文档", features: ["页眉页脚", "SVG", "独立书签", "首页覆盖", "总页数"],
    description: "A5 研究报告：封面独立，正文带品牌页眉与罗马页码；接入代码保留项目书签配置，无需插入目录页。",
    request: { source: research, format: "A5", marginMm: 18, resourceMode: "error",
      outline: { selector: "[data-bookmark]", titleAttribute: "data-bookmark", levelAttribute: "data-level" },
      pageTemplate: {
        header: '<svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="brand"><stop stop-color="#27806c"/><stop offset="1" stop-color="#8cc6b1"/></linearGradient></defs><path d="M2 20 9 4l5 10 3-6 5 12Z" fill="url(#brand)"/></svg><span>山间书店 · 阅读空间研究</span>',
        footer: '<span>研究讨论稿</span><span><span data-pageweft-page></span> / <span data-pageweft-pages></span></span>',
        firstPage: { header: "", footer: "" }
      }, css: `${css}
.research { font-size: 13px; }
.research-cover { text-align: center; padding: 30px 12px; border: 1px solid #92b5a8; }
.research-cover h1 { font-size: 46px; line-height: 1.2; margin: 32px 0; }
.cover-mark { font-size: 30px; letter-spacing: 12px; color: #397d6e; margin: 40px 0; }
.research-chapter { break-before: page; }
.research h2 { font-size: 26px; }
.research h3 { font-size: 14px; margin: 20px 0 6px; break-after: avoid; }
.research blockquote { margin: 18px 0; }
[data-pageweft-header], [data-pageweft-footer] { font-size: 10px; color: #687b77; }
[data-pageweft-header] { gap: 8px; }
[data-pageweft-footer] { justify-content: space-between; --pageweft-page-number-style: upper-roman; }` }
  },
  {
    id: "interview", title: "书店访谈记录", summary: "分析长表 · 单元格跨页续排",
    category: "业务文档", features: ["长单元格", "富文本表格", "跨页续排"],
    description: "完整保留一次访谈的上下文：长单元格跨页续排、表头重复，正文不缩小。",
    request: { source: interview, format: "A5", marginMm: 16, oversizeMode: "error", resourceMode: "error",
      css: `${css}
.interview h1 { font-size: 30px; }
.interview table { table-layout: fixed; font-size: 13px; line-height: 1.9; }
.interview td { vertical-align: top; }
.interview td p { margin: 0 0 12px; }
.interview td p:last-child { margin-bottom: 0; }` }
  },
  {
    id: "reading", title: "夏季阅读记录", summary: "Canvas 图表 · 数据与阅读回顾",
    category: "排版与接入", features: ["Canvas", "DOM 输入", "prepareSource", "稳定快照"],
    description: "修改表格时长后重新预览，图表同步更新；接入代码展示如何绘制 Canvas，再交给 Pageweft 排版。",
    prepareSource: (source) => {
      const canvas = source.querySelector<HTMLCanvasElement>('#reading-chart')!
      // A Canvas owned by the live document can resolve fonts while the input stays inert.
      const bitmap = document.createElement('canvas')
      bitmap.width = canvas.width; bitmap.height = canvas.height
      const context = bitmap.getContext('2d')!
      const rows = [...source.querySelectorAll<HTMLTableRowElement>('tbody tr')]
      const values = rows.map(row => Number(row.querySelector('[data-hours]')!.textContent))
      if (values.some(value => !Number.isFinite(value) || value < 0)) throw new Error('阅读时长必须是非负数')
      canvas.setAttribute('aria-label', rows.map((row, index) => row.cells[0]!.textContent + '阅读' + values[index] + '小时').join('；') + '。详细数据见下表。')
      const maximum = Math.max(20, ...values)
      context.scale(2, 2)
      context.fillStyle = '#f0f5f2'
      context.fillRect(0, 0, 560, 260)
      context.font = '14px sans-serif'
      context.textBaseline = 'middle'
      rows.forEach((row, index) => {
        const y = 54 + index * 72
        context.fillStyle = '#42645c'
        context.fillText(row.cells[0]!.textContent!, 24, y)
        context.fillStyle = '#27806c'
        const width = values[index]! / maximum * 340
        context.fillRect(90, y - 17, width, 34)
        context.fillStyle = '#163d38'
        context.fillText(String(values[index]), 104 + width, y)
      })
      canvas.getContext('2d')!.drawImage(bitmap, 0, 0)
    },
    request: { source: reading, marginMm: 22, resourceMode: "error", oversizeMode: "scale", minScale: 0.8,
      css: `${css}
.reading-log figure { margin: 24px 0; break-inside: avoid; }
.reading-log #reading-chart { display: block; width: 100% !important; height: auto !important; }
.reading-log figcaption { font-size: 11px; color: #687b77; margin-top: 8px; }
.reading-log h2 { break-after: avoid; }` }
  },
  ...featureExamples.map(example => ({ ...example, request: { ...example.request, css: `${css}\n${example.request.css ?? ""}` } }))
]
