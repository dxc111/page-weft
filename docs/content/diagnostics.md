# 可处理的错误，可检查的结果

公开错误继承 `PageweftError`。业务代码按 `code` 分支，用 `phase` 定位阶段；`message` 适合显示，`cause` 用于追踪原始错误或取消原因。

```ts
import { InputError, PageweftError } from "pageweft/browser"

try {
  await view.render({ source: html, marginMm: -1 })
} catch (error) {
  if (error instanceof InputError) {
    console.log(error.issues) // 如 path: ["marginMm"]
  } else if (error instanceof PageweftError) {
    console.error(error.code, error.phase, error.message)
  } else {
    throw error
  }
}
```

## 错误码

| code | 处理建议 |
| --- | --- |
| `INPUT_INVALID` | 修正 `issues` 指向的输入字段；未知字段和重复指定的旧选项也会被拒绝 |
| `BROWSER_UNSUPPORTED` | 换用 Chromium 120+；Node 检查 executablePath |
| `PREPARATION_FAILED` | 查看 SourcePreparationError.failures；检查脚本错误、资源和 ready 事件 |
| `POLICY_FAILED` | 检查策略超时、抛错和返回动作；Document Failure 不能 keep/skip/replace |
| `RENDER_ABORTED` | 调用方主动取消，cause 保存原因；通常无需显示为故障 |
| `RENDER_SUPERSEDED` | 旧预览被新请求或 destroy 取代；忽略旧结果 |
| `RENDER_TIMEOUT` | 整体任务超时；先检查资源等待和文档规模，再决定是否调高时限 |
| `TOC_INVALID_INPUT` | 修正选择器、重复 ID 或目录容器 |
| `TOC_MISSING_TARGET` | 修正目录链接对应的目标 |
| `TOC_NOT_CONVERGED` | 目录未稳定；检查变动的版式和 maxPasses |
| `REPORT_INVALID` | runtime 返回结构不符合报告契约；保留错误并核对构建产物 |
| `RENDER_FAILED` | 其他执行错误；根据 phase、message 和 cause 定位 |

## 主动取消

```ts
import { PageweftError } from "pageweft/browser"

const controller = new AbortController()
const pending = view.render({ source: html }, {
  signal: controller.signal,
  timeoutMs: 600_000
}).catch(error => {
  if (error instanceof PageweftError &&
      ["RENDER_ABORTED", "RENDER_SUPERSEDED"].includes(error.code)) return
  throw error
})
controller.abort("用户离开编辑页")
await pending
```

Node `renderPdf(input, options)` 接受同样的 signal。取消会停止等待和回收渲染资源；已经启动的宿主策略异步工作仍由宿主负责，阻塞的同步代码不能被强行抢占。

## 读取报告

```ts
const { report } = await view.render({ source: html, toc: true })
console.log(report.pageCount)
console.log(report.warnings)
console.log(report.diagnostics.pageOverflow)
console.log(report.diagnostics.performance)
console.log(report.diagnostics.preparation?.failures)
console.log(report.toc?.entries)
```

| 字段 | 如何解释 |
| --- | --- |
| `warnings` | 展开的警告，可能被截断；完整内核计数位于 warningCount |
| `diagnostics.pageGeometry` | 最终纸张和页边距，单位 mm；可能被 @page 覆盖 |
| `diagnostics.pageGeometry.pages` | 逐物理页的 `page/name/width/height/margins`；混合纸张以此数组为准，顶层几何保留默认值 |
| `diagnostics.pageOverflow` | 已检测到溢出的页面数量和像素；count 为 0 不代表全部视觉内容都已验证 |
| `diagnostics.decisions` | 分页决策及 sourceRef；用于关联输入和排版行为 |
| `diagnostics.lists / footnotes` | 列表延续和脚注放置诊断 |
| `diagnostics.performance` | 准备、布局、物化等耗时（ms）、操作与测量计数 |
| `diagnostics.preparation.failures` | 准备阶段失败及策略动作；两端 adapter 追加 |
| `diagnostics.browser` | Node 端的 Chromium 版本及浏览器指标；浏览器预览可缺省 |
| `toc.entries / passes` | 目录树和重排轮数；页号是从 1 开始的物理页号 |

报告数组可能限制展开数量。跨环境传输时会校验报告结构，损坏的报告不会被当成成功的空结果。

## 在工作台复现错误

先成功运行一个样例，再把页边距改为 `-1` 后运行：输入错误会显示出来，上次成功的预览仍保留。将内容清空也能体验输入校验；恢复示例后可以继续运行。
