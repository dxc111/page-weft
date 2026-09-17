# 目录、脚注与动态内容

<p><a href="#/playground">在工作台切换“目录与导航”或“正文与脚注”直接体验 →</a></p>

## 自动目录

```ts
await view.render({
  source: '<h1>概览</h1><p>正文</p><h2>安装</h2><p>步骤</p>',
  toc: true
})
```

默认收集可见的 `h1`–`h3`，自动为缺少 ID 的标题分配目标。用 `data-pageweft-toc-exclude` 排除封面标题。浏览器提供页内链接和导航，Node／CLI 额外写入 PDF 书签。

```ts
toc: {
  title: "阅读导航",
  selector: "h1,h2,h3,h4",
  container: "#contents",
  maxPasses: 8
}
```

`container` 指定的元素必须恰好有一个，省略时可使用已有 `nav[role="doc-toc"]` 或 `[data-pageweft-toc]`；没有这些容器则自动插入。`maxPasses` 为 1–20 的整数，默认 8。

## 保留作者目录

```html
<nav role="doc-toc">
  <ol><li><a href="#setup">从安装开始</a></li></ol>
</nav>
<h1 id="setup">安装与准备</h1>
```

启用 `toc` 后，已有目录链接的文字、顺序和层级会保留，只回填物理页码。目标 ID 必须唯一并可定位。物理页号包括封面、目录和补白页；目前不跟随罗马页码或自定义 CSS counter。

## 让脚注参与分页

```html
<p>正文中的解释<span class="note">这是补充说明。</span>仍然关联本段。</p>
```

```css
.note { float: footnote; }
```

脚注与正文共享页面高度。可在工作台脚注样例的 JSON 报告中检查 `diagnostics.footnotes`；普通绝对定位的页面底部文字不会自动成为脚注。

## 同时显示右侧批注与页底脚注

```ts
await view.render({
  source: `<p><span data-pageweft-annotation-ref="comment-1">Annotated passage</span>
    <a role="doc-noteref" href="#footnote-1">1</a></p>
    <aside id="comment-1" data-pageweft-annotation>Clarify this claim.</aside>
    <aside id="footnote-1" role="doc-footnote">Source evidence.</aside>`,
  annotations: {
    widthMm: 34, gapMm: 6, noteGapMm: 2,
    layout: "padding",
    reserveEmptyColumn: false,
    className: "review-notes"
  },
  css: `.review-notes { font: 11px/1.6 sans-serif; color: #52665d; }
    .review-notes .h2p-annotation-body { border-left: 1px solid #a3b5a6; padding-left: 6px; }`
})
```

`annotations: {}` 使用上述默认尺寸，单位均为 mm。批注独立于脚注，右栏尽量对齐正文范围的第一行，重叠时上下调整；文本批注可以续页。一个范围关联多条批注时，引用属性中以空格分隔 ID。没有有效批注时不预留右栏；省略 `annotations` 时不显示批注，批注定义不会作为正文附录输出。

`layout` 默认 `"flex"`，保持原有横向 Flex 布局。设为 `"padding"` 时，用内容区右内边距预留空间，批注栏绝对定位于物理右侧，减少一层正文容器；正文与页底脚注仍纵向排布。两种模式共用锚点定位、避让及续页算法，均支持下面的宽度、留栏和样式选项；切换布局不代表所有环境都会更快。RTL 文档需要固定右栏时使用 `"padding"`。

`reserveEmptyColumn` 默认 `true`：只要文档含有有效批注，正文页统一预留右栏。设为 `false` 后，仅有可见批注锚点或批注续文的页保留右栏，其余页正文恢复全宽。右栏出现时会重新检查当前页能否排下；必要时把锚点及关联正文移到下一页，因此页数和断点可能改变。强制插入的空白页不保留右栏。

需要让封面、目录或章节扉页保持全宽时，设置 `excludeEmptyColumnClassName: "full-width-page"`，并给对应源内容容器添加 `class="full-width-page"`。该字段接受一个不带 `.`、不含空白的 HTML 类名。正文包含这个类的页面不预留空栏；容器跨页后，各个分片所在页均生效。若该页有实际批注或批注续文，仍保留右栏。判断参与试排和换行计算，失败试排会回滚；省略该字段保持原有行为。它与下面用于栏外观的 `className` 相互独立。

`className` 添加在每页的批注栏 `<aside class="h2p-annotations review-notes">` 上，保留内置类名，支持空白分隔的多个类。自定义样式参与分页测量，并进入预览、PDF 和打印。字体、颜色、边框等通过 CSS 设置；栏宽及栏间距继续使用 `widthMm`、`gapMm`，避免覆盖引擎控制的定位、宽高和隐藏状态。

页底脚注与正文共用左栏宽度和高度，右侧批注使用独立的整栏高度。编号和待续队列互不混用。图像、表格、代码块及 Flex/Grid 批注作为整体处理，超过空栏时使用 `oversizeMode: "scale"` 和 `minScale`，无法完整显示则明确报错，不静默裁切。批注只提供静态展示，不提供编辑或回复功能。

浏览器预览、`printDocument` 和 Node `renderPdf()` 使用同一排版结果。可在工作台“书稿校读记录”中查看效果，并用 `diagnostics.annotations` 核对锚点页、实际位置和续片。

## 执行一次输入脚本

工作台默认关闭输入脚本。动态内容需要由宿主明确启用：

```ts
await view.render({
  source: `<div id="chart">准备图表</div><script>
    document.querySelector('#chart').textContent = '图表准备完成'
    dispatchEvent(new Event('html2pdf:ready'))
  </script>`
}, {
  scripts: { enabled: true, ready: "signal", timeoutMs: 5_000 }
})
```

浏览器使用 sandbox iframe，Node 使用独立准备页面。准备完成后生成移除脚本和事件属性的快照；目录重排不会再次执行输入脚本。脚本隔离不是抵御 CPU／内存耗尽的多租户边界。

## 替换失败资源

```ts
import type { FailurePolicy } from "pageweft/browser"

const failurePolicy: FailurePolicy = failure => {
  if (failure.code === "RESOURCE_ERROR" && failure.sourceRef) {
    return { action: "replace", fragment: { html: "<p>图表暂不可用</p>" } }
  }
  return { action: "abort" }
}
await view.render({ source: html }, {
  scripts: { enabled: true },
  failurePolicy,
  failurePolicyTimeoutMs: 1_000
})
```

TypeScript 宿主可将函数标注为 `FailurePolicy`，从 `pageweft/browser` 或 `pageweft/node` 导入。Node 通过 `renderPdf({ html }, options)` 使用相同策略。

策略仅处理准备阶段报告的失败，不是所有分页警告的通用 hook。Document Failure 只能 `abort` 或 `continue`；具有 sourceRef 的节点还可 `keep`、`skip` 或 `replace`。替换片段只应用一轮，不执行脚本，也不递归触发策略。

CLI 可在可信本地 `pageweft.config.mjs` 中导出 `failurePolicy`，再运行：

```bash
npx --no-install pageweft article.html --scripts --config pageweft.config.mjs -o article.pdf
```
