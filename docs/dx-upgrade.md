# DX 架构升级与迁移

本次升级围绕调用契约、任务生命周期、两端快照一致性和可复现开发验证展开。保留一个包和现有浏览器/Node/CLI 入口，继续使用现有依赖。

## 行为变化

| 原问题 | 升级结果 | 主要入口 |
| --- | --- | --- |
| 库调用绕过 CLI 校验，必须填写全部排版字段 | 统一校验、默认值和带字段路径的 `InputError` | `src/contract.ts`、`src/render-options.ts` |
| 浏览器请求同时承载内容和运行控制 | 内容放第一参数，取消、超时、脚本和策略放第二参数 | `src/browser/paginated-view.ts` |
| 取消可能留下未结束的 Promise，启动不计入总超时 | 每次调用拥有任务、截止时间和资源清理责任 | `src/render-task.ts`、两端 adapter |
| 新请求会先清空成功预览 | 候选 iframe 完成后发布；失败或取消保留上次成功结果 | `src/browser/paginated-view.ts` |
| Node 与浏览器分别实现 fallback 替换 | 共享 DOM 替换和最终快照清理，fallback 事件不执行 | `src/browser/snapshot.ts` |
| 报告依赖 `unknown` 和断言 | 单一报告 Schema 推导公共类型，并校验 runtime 输出 | `src/pagination-report.ts` |
| 分页入口混合准备、样式、分片和诊断 | 准备、样式、诊断各自拥有模块，入口保留分片编排 | `src/browser/pagination/` |
| 文档站内嵌代码缺少传递依赖监听 | tsup/Vite 共用构建入口，内核变更使预览重载 | `build/browser-runtime.ts` |
| 包验收复用仓库依赖 | 临时消费者真正安装 tarball，按包名导入和检查声明 | `test/package.acceptance.ts` |

## 迁移方式

浏览器最小请求：

```ts
const result = await view.render({ source: html }, {
  signal: controller.signal,
  timeoutMs: 600_000
})
```

Node 最小请求：

```ts
const output = await renderPdf({ html }, { baseDirectory: process.cwd() })
```

省略排版字段时使用空 CSS、A4 纵向、14 mm 页边距、`scale` 超高元素策略；Node 默认打印背景。显式非法值不会回退成默认值。

浏览器第一参数中的 `scripts`、`failurePolicy`、`failurePolicyTimeoutMs` 继续兼容，并标记为 deprecated。迁移时将它们移到第二参数。同一字段在两处出现会报 `INPUT_INVALID`，避免隐式覆盖。

公开错误统一继承 `PageweftError`，提供 `code`、`phase`、`message` 和可选 `cause`；既有错误类继续保留。取消错误的 `cause` 是调用方的 signal reason。Node 跨 CDP 传递目录错误时显式保留名称和消息，不依赖产物中的类名。

新预览成功前，上次成功返回的 DOM 仍然有效。下一次成功替换或 `destroy()` 后，调用方应释放旧结果引用。被更新请求取代的 Promise 仍需调用方处理。

## Review 分组

建议按下列顺序审查和拆分提交；错误契约与任务原语先于依赖它们的 adapter。分页模块搬迁与 API 行为变更分开审查。本说明不表示已创建提交。

1. **快照一致性修复**：共享 fallback 应用、Node 禁止事件执行，以及两端回归用例。
2. **公共错误契约**：错误基类、既有错误兼容、CLI 输入错误退出码、跨环境错误还原。
3. **输入与运行选项**：默认值、共同 Schema、旧字段兼容和字段定位。
4. **任务生命周期**：取消原语、总截止时间、迟到资源回收；随后分别接入 Browser 和 Node。
5. **公共报告模型**：Schema、导出、跨环境校验，以及调用点移除类型断言。
6. **分页内部拆分**：先移动样式，再移动输入准备和诊断汇总；保留既有算法。
7. **开发与发布验证**：共享构建插件、传递依赖更新、独立消费者和迁移文档。

## 验证与取舍

`pnpm check` 依次运行类型检查、单元测试、产物构建、真实 Chromium 浏览器测试、Node/CLI/PDF 测试、独立消费者安装、Docs 构建和文档站验收。包验收需要 npm registry 可达；浏览器验收需要本机 Chromium 和临时监听端口。

新增验收覆盖取消、超时、迟到资源、失败保留旧预览、fallback 事件不执行、两端目录结果一致、无效报告拒绝，以及 Vite 传递依赖变更。PDF 验收独立检查物理页码、目录内链和书签层级。

2026-09-05 的完整 `pnpm check` 已通过：

| 验证 | 结果 |
| --- | --- |
| TypeScript 与 tsup | 通过 |
| 单元测试 | 33/33 |
| 真实 Chromium 浏览器验收（含 Vite 更新） | 34/34 |
| Node、CLI、PDF 目录和书签 | 18/18 |
| 独立安装消费者 | 3/3 |
| 独立 Docs | `pnpm build:docs` / `pnpm test:docs`，与内核验收分别执行 |

共享校验使用已有 Effect Schema。为保持静态浏览器入口可直接加载，将校验依赖打入浏览器产物并压缩。当前构建的 `dist/index.js` 约 384 KiB，gzip 后约 120 KiB；纯分页 `dist/public/render.js` 约 50 KiB，gzip 后约 17 KiB。入口体积增加是统一运行时校验的成本，尚未进行加载性能基准或新增体积预算门禁。

本次验收不包含完整截图差异或 10/100/500 页性能基准。不同 Chromium、字体和资源环境仍须用实际文档验证；取消也不能抢占宿主线程上阻塞的同步代码，已经开始的宿主策略异步工作由宿主管理。
