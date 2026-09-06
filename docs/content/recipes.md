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
