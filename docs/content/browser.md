# PaginatedView

构造时绑定容器，`render(input, options)` 接收内容和运行选项，返回真实分页 DOM。最小请求只需 `source`。

<p><a href="#/playground">编辑 HTML/CSS 并直接试用 →</a></p>

```ts
import { PaginatedView } from "pageweft/browser"

const view = new PaginatedView(document.querySelector("#preview")!)
const result = await view.render({
  source: document.querySelector("#article")!
})

console.log(result.pageCount)
console.log(result.report.warnings)
console.log(result.report.diagnostics.pageOverflow.count)
```

## 接口语义

<table>
  <thead><tr><th>字段</th><th>作用</th></tr></thead>
  <tbody>
    <tr><td><code>source</code></td><td>HTML 字符串、Element 或 DocumentFragment</td></tr>
    <tr><td><code>css</code></td><td>参与分页测量和视图输出的完整 CSS 文本</td></tr>
    <tr><td><code>format / landscape / marginMm</code></td><td>与 Node/CLI 使用同一份页面几何模型</td></tr>
    <tr><td><code>oversizeMode</code></td><td>超高原子元素选择缩放或保留溢出</td></tr>
    <tr><td><code>options.scripts</code></td><td>第二参数中显式启用一次性 sandbox 脚本准备；默认关闭</td></tr>
    <tr><td><code>options.failurePolicy</code></td><td>由宿主决定失败时终止、继续、保留、跳过或替换节点</td></tr>
    <tr><td><code>options.signal / timeoutMs</code></td><td>取消与覆盖整个任务的截止时间，默认 10 分钟；0 表示无截止时间</td></tr>
  </tbody>
</table>

结果包含本项目自己的 `pageCount`、分页 `report`、实际 `pages` 节点和承载它们的 `frame`。`durationMs` 来自分页诊断，而不是宿主页面计时。

只需提供 `source`；其余默认值为空 CSS、A4 纵向、14 mm 页边距与 scale。`PaginationReport` 从浏览器和 Node 入口导出。非法输入返回 `InputError`，错误提供稳定的 `code`、`phase` 和输入位置。

### 请求参数

| 参数 | 类型 / 限制 | 默认值 |
| --- | --- | --- |
| `source` | HTML 字符串、Element 或 DocumentFragment；字符串不能为空，不设长度上限 | 必填 |
| `css` | CSS 字符串，不设长度上限 | `""` |
| `format` | `"A4"`、`"A5"`、`"Letter"`、`"Legal"` | `"A4"` |
| `landscape` | boolean | `false` |
| `marginMm` | 0–50，单位 mm | `14` |
| `oversizeMode` | `"scale"`、`"overflow"` 或 `"error"` | `"scale"` |
| `minScale` | 最小允许缩放比例，0 < 值 ≤ 1 | 无下限，兼容原行为 |
| `resourceMode` | `"warn"` 或 `"error"`，处理坏图、字体加载失败及外部样式表 | `"warn"` |
| `toc` | boolean 或 TocOptions | 关闭 |
| `outline` | boolean 或 OutlineOptions；独立书签默认收集 h1–h6 | 随 toc；无 toc 时关闭 |
| `pageTemplate` | `{ header?, footer?, firstPage? }`，HTML 页边距模板 | 无 |
| `annotations` | `{ layout?, widthMm?, gapMm?, noteGapMm?, reserveEmptyColumn?, excludeEmptyColumnClassName?, className? }`，独立右侧批注；`layout` 为 `"flex"` 或 `"padding"`，宽度为有限正数，间距为有限非负数 | 关闭；启用后 `layout: "flex"`，尺寸分别为 34、6、2 mm，`reserveEmptyColumn: true`，无排除类名或自定义栏类名 |

内容中的 `@page` 可以覆盖默认页面几何；例如其他纸型可使用 `css: "@page { size: A5; }"`。CSS 被解释为 print media；资源路径仍由宿主页面的 URL 环境决定。

### 第二参数：RenderOptions

| 参数 | 作用 | 默认值 |
| --- | --- | --- |
| `signal` | AbortSignal；取消原因保存在错误 `cause` 中 | 无 |
| `baseUrl` | 绝对资源基址 | 输入元素所属文档或宿主页的基址 |
| `timeoutMs` | 整个任务截止时间；0 表示不限时，正整数最大 2,147,483,647 ms | `600000` |
| `scripts.enabled` | 执行一次输入脚本 | `false` |
| `scripts.ready` | `"load"` 或 `"signal"` | `"load"` |
| `scripts.timeoutMs` | 准备阶段时限，1–120000 ms | `5000` |
| `scripts.nonce` | 宿主 CSP 授权隔离文档脚本使用的当前 nonce | 不设置 |
| `failurePolicy` | 返回 abort/continue/keep/skip/replace 的宿主函数 | 遇准备失败则终止 |
| `failurePolicyTimeoutMs` | 每次策略调用的时限，正整数 | `1000` |

宿主使用 nonce 型 CSP 时，可在 `scripts.nonce` 传入当前页面的 nonce。仅当 `scripts.enabled` 为 `true` 时，它会授权隔离准备文档中的脚本；iframe 保持 `allow-scripts` 沙箱，不获得宿主同源权限。nonce 由宿主每次响应生成，不应写死在模板或持久化到文档中；不需要放开主页面的 `unsafe-inline`。

### 返回值

`pageCount` 是页数，`pages` 是页面元素数组，`frame` 是承载分页结果的 iframe。`report` 包含警告、溢出页、列表、脚注、性能及可选目录；有有效批注时还包含独立的 `diagnostics.annotations`。`durationMs` 只表示内核诊断耗时；统计用户等待的完整耗时应在调用前后使用 `performance.now()`。

`printDocument` 是已完成排版的 HTML、纸张尺寸、页数和书签目标，可跨 IPC 传递，并在视图销毁后继续使用。宿主直接打印其 `html`，无需再次分页；`pageweft/node` 的 `completePdf()` 校验实际 PDF 并添加书签。外部资源字节未打包。详见[Desktop 接入](#/desktop)。

## 隔离与生命周期

分页内核需要控制测量文档的 `head` 和 `body`，所以 `PaginatedView` 在目标容器中创建独立 iframe。这样浏览器导入不会清空宿主应用，也不会让分页 CSS 泄漏到应用页面。它是布局隔离，不是恶意 HTML 安全沙箱；输入仍遵循本项目的本地可信内容边界。

```ts
await view.render(nextRequest) // 替换当前视图
view.destroy()                 // 移除 iframe
```

连续 `render()` 使用 latest-wins：过期请求以 `PaginatedViewSupersededError` 结束，不能覆盖最新页面。

新请求成功前保留上一份成功预览；失败或取消不会清空它。`destroy()` 会取消正在进行的请求，允许重复调用。显式取消抛出 `RenderAbortedError`，其 `cause` 保存调用者提供的取消原因。

```ts
await view.render({ source: html }, {
  signal: controller.signal,
  timeoutMs: 600_000,
  scripts: { enabled: true, ready: "signal" }
})
```

旧请求里的脚本与策略字段仍兼容，已标记 deprecated；与第二参数重复指定同一选项时会报输入错误。

显式入口 `pageweft/browser` 与包根入口等价。它们都是 browser-safe bundle，不导入 Puppeteer、Node 内置模块或 CLI。Node PDF 接口位于 `pageweft/node`，CLI 则由安装本地包后的 `npx --no-install pageweft input.html` 调用。
