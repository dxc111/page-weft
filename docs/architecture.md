# html2pdf-studio 分层架构

## 1. 架构约束

html2pdf-studio 从 W3C 规范以及同类项目的公开能力提炼需求，但分页算法、状态、诊断和公开接口均按本项目实现设计，不复制 Paged.js 或 Vivliostyle 的内部结构。

v1 固定以下边界：

- 生产源码仅使用 TypeScript；`dist/**/*.js` 是唯一发布 JavaScript，由构建生成；
- 浏览器预览与 CLI/Node 完全独立，不请求本地或远程渲染服务；
- 浏览器入口返回分页 DOM，Node 入口返回 PDF bytes/report，CLI 只负责文件与进程语义；
- 浏览器和 Node 共享 Stable Snapshot、Failure Policy、请求模型和分页内核；
- 支持 Chromium 120+；Node 使用 `puppeteer-core` 驱动用户已有的 Chrome/Chromium；
- 同一语义输入应产生一致的分页决策，但不同 Chromium、字体和资源环境不承诺逐像素一致。

领域术语见仓库根目录的 [`CONTEXT.md`](../CONTEXT.md)，浏览器与 headless 分离决策见 [`ADR 0001`](adr/0001-separate-browser-preview-from-headless-export.md)。

## 2. 依赖方向

```text
                         ┌──────────────────────┐
                         │  Contract / Domain   │
                         │ request, report,     │
                         │ stable snapshot,     │
                         │ failure decision     │
                         └──────────┬───────────┘
                                    │
                         ┌──────────▼───────────┐
                         │  Pagination Kernel   │
                         │ layout, page rules,  │
                         │ list/table/footnote  │
                         └───────┬───────┬──────┘
                                 │       │
                  ┌──────────────▼─┐   ┌─▼────────────────┐
                  │ Browser Adapter│   │ Headless Adapter │
                  │ DOM pages      │   │ Puppeteer + PDF  │
                  └───────┬────────┘   └────────┬─────────┘
                          │                     │
                  ┌───────▼────────┐   ┌────────▼─────────┐
                  │ Static Studio  │   │ Node API / CLI   │
                  │ host browser   │   │ bytes / file I/O │
                  └────────────────┘   └──────────────────┘
```

外层只能依赖内层。分页模块不知道 Puppeteer、文件系统、CLI 参数、宿主 UI 或 HTTP；Browser Adapter 不导入 Node 内置模块；Headless Adapter 不负责输出路径和退出码；CLI 不复制分页逻辑。

## 3. 模块责任

### Contract / Domain

`src/contract.ts` 与 `src/render-model.ts` 定义版本化渲染请求、纸张、超高元素策略和报告基础结构。`src/browser/source-preparation.ts` 定义 Stable Snapshot 与输入准备失败；`src/browser/failure-policy.ts` 定义宿主可控制的失败决定。

这一层只表达语义，不暴露可被调用方长期持有和修改的 live layout DOM。

### Source Preparation

脚本默认关闭。启用后，输入先进入没有 `allow-same-origin` 的 sandbox iframe：

1. 注册脚本异常、Promise rejection、资源失败和 ready timeout；
2. 等待 `load` 或调用方选择的 `html2pdf:ready`；
3. 为节点分配稳定 source ref；
4. 克隆文档并移除 script/iframe/object/embed、事件属性和 JavaScript URL；
5. 输出 inert Stable Snapshot。

浏览器和 Node 都消费这个结果，不在分页阶段再次执行输入脚本。

### Failure Policy

Failure Policy 属于宿主代码，而不是分页内核的隐式全局 hook。它逐个接收结构化失败并返回：

- `abort`：终止；
- `continue`：保留可用快照并继续；
- `keep`：保留失败节点；
- `skip`：删除失败节点；
- `replace`：用声明式 HTML/CSS fallback 替换失败节点。

节点动作要求稳定 `sourceRef`；Document Failure 只能 abort/continue。策略具有独立超时，策略异常或无效返回值会终止任务。fallback 只应用一轮，不执行脚本，也不会递归进入 Failure Policy。

### Pagination Kernel

`src/browser/pagination/` 是核心深模块。它在真实 Chromium layout 中负责：

- print cascade 与页面几何；
- 普通块、文本、列表、表格和脚注 fragmentation；
- forced/avoid break、左右页补白和超高元素策略；
- 页面 DOM、warning、decision 与性能诊断。

输入输出 seam 是完整 `RenderRequest` 与 `PaginationReport`。内部 `PageWriter`、layout run、文本切分、脚注队列和表格网格不进入公共 API。

### Browser Adapter

`PaginatedView` 在宿主容器内创建可访问的同源 iframe，加载内嵌分页 runtime，并返回 `pages`、`frame` 和 `report`。该名称表达分页语义，并避免与 Electron `BrowserView` 混淆。它只做显式渲染；连续请求通过单调 revision 实现 latest-wins，过期结果不会替换新视图。

浏览器资源由宿主浏览器的 URL、CORS、CSP 和认证环境决定。Browser Adapter 不访问 CLI、Node、文件系统或 HTTP 渲染接口。

### Headless Adapter

`renderPdf(request, options)` 使用 `puppeteer-core` 启动系统 Chromium。它在独立页面准备输入，在第二个 inert 页面运行同一分页 runtime，最后调用 Chromium PDF 输出并返回：

```ts
type RenderOutput = {
  bytes: Uint8Array
  report: PaginationReport
}
```

相对资源通过内部 request interception 从 `baseDirectory` 读取；路径必须保持在该目录内。远程 HTTP(S) 默认阻止，只有调用方显式允许才放行。这里没有 HTTP server 或自写 CDP client。

### CLI

CLI 是最外层 adapter，负责 stdin/文件输入、CSS 文件、输出覆盖保护、JSON report、配置模块和退出码。它调用 `renderPdf`，不提供守护进程或网页服务。

配置模块只在 `--scripts --config` 下显式加载，并作为可信 Node 宿主代码执行。CLI 内置 Failure Policy 仅提供 abort/continue/skip；更复杂的 replace 由配置模块返回声明式 fragment。

## 4. 公共入口

| 入口 | 环境 | 输出 | 允许的依赖 |
|---|---|---|---|
| `html2pdf-studio` | Chromium 120+ | DOM pages/report | Web Platform |
| `html2pdf-studio/browser` | Chromium 120+ | DOM pages/report | Web Platform |
| `html2pdf-studio/node` | Node 20+ | PDF bytes/report | Node + puppeteer-core |
| `html2pdf-studio` bin | shell | PDF file/stdout + report | Node entry + filesystem |
| `dist/public/` | static host | Browser Studio | Browser entry only |

包根入口必须保持 browser-safe。任何 Node-only export 都只能出现在 `/node` 或 CLI bundle。

## 5. 生命周期与失败边界

- PaginatedView：显式 `render`；新 revision 取代旧 revision；`destroy` 使进行中的结果失效并移除 iframe。
- Headless：一次调用一次 BrowserContext；AbortSignal 会关闭本次浏览器；无跨任务全局 session。
- Script timeout：正常情况下形成 `SCRIPT_TIMEOUT` 并交给 Failure Policy；若 sandbox 自身无法返回快照，则作为准备失败终止。
- Resource failure：带 source ref 时可 keep/skip/replace；没有 source ref 时只能 continue/abort。
- Chromium 不满足 120+：PaginatedView 和 Headless 都以 `UnsupportedBrowserError` fail fast。

## 6. 测试与发布门禁

测试按 seam 分层：

1. 纯 TypeScript 单元测试：请求模型、分页算法、Failure Policy、Chromium 版本边界；
2. 真实 Chromium 浏览器测试：npm browser import、静态 Studio 无 API 请求、脚本快照、fallback、timeout、latest-wins；
3. Node 测试：直接 PDF bytes/report、本地资源、脚本与策略；
4. CLI 测试：文件/stdin、覆盖保护、配置模块和退出码；
5. package 测试：`pnpm pack` allowlist、从 tarball 解包导入、项目外 CLI 导出；
6. Storybook build：接口文档和样稿可构建。

构建、真实浏览器、PDF 字节、tarball 和 Storybook 是不同证据，不能互相替代。性能预算、截图差异、PDF 文本/链接与 10/100/500 页基准继续作为独立门禁演进。
