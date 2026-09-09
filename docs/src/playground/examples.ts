import type { PaginatedViewRequest } from "../../../src/index.js"
import article from "./samples/moonlight.html?raw"
import book from "./samples/alice.html?raw"
import reference from "./samples/http-status.html?raw"
import annotated from "./samples/lanting.html?raw"
import quote from "./samples/quote.html?raw"

export type PlaygroundExample = Readonly<{
  id: string
  title: string
  summary: string
  description: string
  request: PaginatedViewRequest & { source: string }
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
    description: "朱自清的散文原作，体验中文段落、引文与阅读版式。",
    request: { source: article, css, marginMm: 22 }
  },
  {
    id: "toc", title: "爱丽丝梦游仙境", summary: "英文书籍 · 封面与目录",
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
  {
    id: "table", title: "HTTP 状态码速查", summary: "技术参考 · IANA 数据",
    description: "真实状态码与规范链接，查阅长表并观察连续表头。",
    request: { source: reference, css, marginMm: 18 }
  },
  {
    id: "footnotes", title: "兰亭集序", summary: "古文阅读 · 词语脚注",
    description: "王羲之原文与独立编写的词语注释，正文与页下注释对应。",
    request: { source: annotated, css, marginMm: 22 }
  },
  {
    id: "invoice", title: "品牌网站报价单", summary: "商务文档 · 演示数据",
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
  }
]
