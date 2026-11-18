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
| `resourceMode` | `"warn"` 或 `"error"`，处理坏图、CSS 背景、字体、外部样式表及未转换媒体 | `"warn"` |
| `toc` | boolean 或 TocOptions | 关闭 |
| `outline` | boolean 或 OutlineOptions；独立书签默认收集 h1–h6 | 随 toc；无 toc 时关闭 |
| `pageTemplate` | `{ header?, footer?, firstPage? }`，HTML 页边距模板 | 无 |
| `annotations` | `{ layout?, widthMm?, gapMm?, noteGapMm?, reserveEmptyColumn?, excludeEmptyColumnClassName?, className? }`，独立右侧批注；`layout` 为 `"flex"` 或 `"padding"`，宽度为有限正数，间距为有限非负数 | 关闭；启用后 `layout: "flex"`，尺寸分别为 34、6、2 mm，`reserveEmptyColumn: true`，无排除类名或自定义栏类名 |

内容中的 `@page` 可以覆盖默认页面几何；例如其他纸型可使用 `css: "@page { size: A5; }"`。CSS 被解释为 print media；资源路径仍由宿主页面的 URL 环境决定。

### 对已排版组件跳过超页缩放

给宿主已经处理内部排版的组件添加 `data-pageweft-skip-oversize`：

```html
<section data-pageweft-skip-oversize style="break-inside:avoid">
  已预拆分的竖排、滚动容器或其他独立排版组件
</section>
```

属性存在即生效。分页仍检查组件外框和页面可用高度，但不把组件内部的文字范围、滚动内容和变换后代用于超宽判断，也不自动缩放这个组件。宿主需确保内部内容已正确排版；未标记的元素保持原有缩放行为。

显式分页、脚注保留和页面高度限制仍然有效。外框本身超页时保留原尺寸并报告 `OVERSIZE_OVERFLOW`；`oversizeMode: "error"` 仍会拒绝真正超页的组件。最终的溢出诊断不会因该属性而被关闭。

### 第二参数：RenderOptions

| 参数 | 作用 | 默认值 |
| --- | --- | --- |
| `signal` | AbortSignal；取消原因保存在错误 `cause` 中 | 无 |
| `onEvent` | 接收阶段、进度、中途问题和结束事件 | 无 |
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

## 进度、中途问题与完成通知

浏览器、Node 的运行选项共用 `onEvent`。回调只负责观察；处理资源失败仍使用 `failurePolicy` 或 `resourceMode`。

```ts
const result = await view.render({ source: html }, {
  signal: controller.signal,
  onEvent(event) {
    switch (event.type) {
      case "stage":
        console.log("当前阶段", event.stage)
        break
      case "progress":
        console.log(`第 ${event.pass} 轮，正在排第 ${event.currentPage} 页`)
        break
      case "issue":
        console.warn(event.issue.message, event.issue.action)
        break
      case "completed":
        console.log("预览已就绪", event.pageCount, event.warningCount)
        break
      case "failed":
      case "cancelled":
        console.log(event.error.code, event.error.message)
    }
  }
})
```

| 事件 | 数据与时机 |
| --- | --- |
| `stage` | `stage` 为 `prepare`、`layout`、`export`；浏览器预览不产生 `export` |
| `progress` | `stage: "layout"`、`pass`、`currentPage`；当前轮从 0 开始，总页数尚未知，无百分比。连续更新最多约每 100 ms 一次，轮次开始和结束另行通知 |
| `issue` | `issue` 含 `code`、`phase`、`message`、`action`，可选 `sourceRef`、`page`、`pass`。准备阶段先通知 `pending`，再用同一 `id` 通知策略决定；`id` 仅在本次调用内有效 |
| `completed` | `result: "preview"` 或 `"pdf"`、`pageCount`、`warnings`、`warningCount`；PDF 完成不代表宿主已保存文件 |
| `failed` / `cancelled` | 可序列化的 `error: { code, phase, message }`；Promise 仍拒绝，调用方仍须处理异常 |

`action` 是 `pending`、`continue`、`keep`、`skip`、`replace` 或 `abort`，表示问题已识别或策略选择，不能据此推断资源已恢复。策略本身失败时任务会发送 `failed`。布局问题可能在目录重排的不同轮次重复报告，应按 `pass` 理解；最终警告摘要以 `completed` / 返回报告为准。

每次调用拥有独立通知序列，且只有一个结束事件；结束或取消后不再推送进度。被新请求替代的旧调用收到自己的 `cancelled`，宿主应按调用或自己的任务 ID 区分 UI。事件及其数据为只读快照。回调返回值不改变渲染；异步回调不阻塞任务，因此接入方应在回调中同步更新状态或排入自己的消息队列。回调抛错或 Promise 拒绝会输出 `EVENT_OBSERVER_FAILED` 控制台诊断，不影响文档结果。

显式入口 `pageweft/browser` 与包根入口等价。它们都是 browser-safe bundle，不导入 Puppeteer、Node 内置模块或 CLI。Node PDF 接口位于 `pageweft/node`，CLI 则由安装本地包后的 `npx --no-install pageweft input.html` 调用。

### CSS 背景、媒体移除与视觉边界

正文、`::before` / `::after`、页眉页脚和完整纸张模板的生效背景会按 URL 去重并等待解码。失败在默认 `resourceMode: "warn"` 下添加 `RESOURCE_BACKGROUND_FAILED` 警告及 decision，包含 `url`、可取得的 `sourceRef`、`page`，伪元素另含 `pseudo`；`resourceMode: "error"` 抛出已有的 `RESOURCE_FAILED`。`image-set()` 按当前设备密度和图片类型选择候选，未选中的资源不会造成失败。本项仅覆盖 background-image，不将 mask、border-image 或任意 CSS 绘图资源宣称为已验证。

分页结束后会再次检查实际页面中的背景，包括仅匹配分页片段的规则；没有配置 `pageTemplate` 时也会检查。复用本次渲染的资源等待结果，同一源元素的失败不会因续页重复告警。等待仍受本次渲染的超时与取消约束。

安全清理继续移除 `iframe/object/embed`。默认返回 `CONTENT_MEDIA_REMOVED` 警告与 decision（`tagName`、`url`、`sourceRef`，模板还包含页码）；显式 `resourceMode: "error"` 会拒绝未替换媒体。这是严格模式对原先静默丢内容行为的修正，默认仍允许完成。调用方可在输入中提供普通图片、标题和超链接作为静态替代。脚本准备环境用 CSP 阻止外链框架和 object，并在动态插入的媒体执行前清理节点；调用方自身显式启用的输入脚本仍按原接口执行。

报告新增可选 `diagnostics.visualOverflow: { count, items }`，每项包含 `page`、`sourceRef` 和 `left/right/top/bottom` 超出正文区域的 CSS 像素；最多保留 100 项。原 `pageOverflow` 纵向滚动高度语义不变。视觉检查考虑元素 transform 和祖先 overflow 裁剪，但不计算全部滤镜、蒙版、伪元素墨迹，也无法判断 Chromium 是否真正把图片画进 PDF。严格输出验收仍需检查最终 PDF 的对象、文字、链接及渲染图像。
