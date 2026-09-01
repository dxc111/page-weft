# html2pdf-studio

一个本地优先、MIT 许可的开源 HTML → PDF Studio。项目自研 DOM 分页内核，不调用任何第三方 HTML→PDF 或分页库。

## 已实现

- `@media print` 下测量并在同一布局状态输出；
- 普通块递归分页、grapheme 安全文本切片和 `orphans`/`widows` 行盒约束；
- 嵌套 `ol`/`ul` 跨页，保留缩进并延续 `start`、`reversed`、`li[value]` 与项目标记；
- `break-before`、`break-after`、`break-inside: avoid`，含 left/right/recto/verso 空白页；
- transform 视觉边界检测和超高元素缩放/溢出策略；
- 表格按 tbody/rowspan 行组分页、重复 thead、终片 tfoot 与延续列宽；
- `float: footnote` 及 DPUB-ARIA 脚注，支持超长正文跨页、`footnote-display`、`footnote-policy` 与 `@footnote` 区域样式；
- CSS `@page` 标准纸张/自定义尺寸/四边 margin 和 Chrome 原生 margin boxes；
- HTML/CSS 编辑、PDF 预览、下载与分页报告；
- 自研最小 Chrome DevTools Protocol client；
- 版本化输入转换/只读观察扩展，及可注入 scheduler/安全上限；
- Effect Schema、Scope、Semaphore、主动取消 timeout 与 typed errors。

## 运行

要求 Node.js 20+、pnpm，以及本机 Chrome/Chromium。

```bash
pnpm install
pnpm dev
```

打开 `http://127.0.0.1:4173`。

```bash
pnpm check
pnpm build
pnpm start
pnpm smoke # 需先启动服务；生成并校验跨页压力样稿
pnpm smoke:page-rules
pnpm smoke:page-sides
pnpm smoke:margin-boxes
pnpm smoke:list-footnotes
pnpm smoke:footnote-continuation
pnpm smoke:resources
pnpm smoke:timeout # 自行启动隔离服务，验证真实取消与恢复
pnpm benchmark:quick
```

环境变量：

- `PORT`：默认 `4173`；
- `CHROMIUM_EXECUTABLE_PATH`：Chrome/Chromium 路径；macOS 会自动查找常见安装位置；
- `RENDER_TIMEOUT_MS`：默认 `30000`；
- `RENDER_CONCURRENCY`：默认 `2`，范围 1–8。

## API

`POST /api/render` 接收 JSON，成功返回 `application/pdf`。分页页数、缩放/溢出警告和几何诊断位于 `x-html2pdf-report` 响应头。

```json
{
  "html": "<h1>Hello</h1>",
  "css": "@media print { h1 { color: navy } }",
  "format": "A4",
  "landscape": false,
  "printBackground": true,
  "marginMm": 14,
  "oversizeMode": "scale"
}
```

脚注既可使用 GCPM 风格的行内写法：

```html
正文<span class="footnote">脚注内容</span>
<style>.footnote { float: footnote; }</style>
```

也可使用显式语义配对：`<a role="doc-noteref" href="#fn-1"></a>` 与
`<aside id="fn-1" role="doc-footnote">…</aside>`。空引用会由内核生成编号；显式引用文本会同时作为脚注标记。

脚注区和困难分页策略可直接使用 GCPM 写法：

```css
@page { @footnote { max-height: 35%; border-top: 1px solid currentColor; } }
.footnote { footnote-display: compact; footnote-policy: line; }
```

`auto` 可把正文延后到引用之后的页面；`line` 会把引用所在行移页；`block` 会移动包含引用的块。超长文本脚注以 grapheme 安全断点延续，并为首片保留链接目标。

## 安全与能力边界

输入脚本、iframe/object/embed/link 会被移除，远程 HTTP(S) 子资源默认被阻止，服务只监听 `127.0.0.1`。它仍是本地可信输入工具，不是多租户恶意 HTML 沙箱。

flex/grid 目前作为原子块；超高 table cell 和含表格/图片的超长脚注正文仍按原子对象处理；命名/伪类页各自的 `@footnote` cascade、脚注自定义 counter/pseudo、浮动体、增量预览和 PDF/UA 合规仍未完成。50ms 交互长任务门禁目前也未通过，不应把现有精确导出等同于高性能虚拟化预览。详见[架构设计](docs/architecture.md)、[完整需求](docs/pagination-requirements.md)与[方案调研](docs/html-to-pdf-open-source-research.md)。
