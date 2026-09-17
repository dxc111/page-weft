# Pageweft 分层架构

## 1. 架构约束

Pageweft 从 W3C 规范以及同类项目的公开能力提炼需求，但分页算法、状态、诊断和公开接口均按本项目实现设计，不复制 Paged.js 或 Vivliostyle 的内部结构。

v1 固定以下边界：

- 生产源码仅使用 TypeScript；`dist/**/*.js` 是唯一发布 JavaScript，由构建生成；
- 浏览器预览与 CLI/Node 完全独立，不请求本地或远程渲染服务；
- 浏览器入口返回分页 DOM，Node 入口返回 PDF bytes/report，CLI 只负责文件与进程语义；
- 浏览器和 Node 共享 Stable Snapshot、Failure Policy、请求模型和分页内核；
- 支持 Chromium 120+；Node 使用 `puppeteer-core` 驱动用户已有的 Chrome/Chromium；
- 同一语义输入应产生一致的分页决策，但不同 Chromium、字体和资源环境不承诺逐像素一致。

领域术语见仓库根目录的 [`CONTEXT.md`](../CONTEXT.md)，浏览器与 headless 分离决策见 [`ADR 0001`](adr/0001-separate-browser-preview-from-headless-export.md)。

2026-09-17 的六项审查结论、实施范围和验收记录见[架构审查实施记录](architecture-deepening.md)。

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

`src/contract.ts` 与 `src/render-model.ts` 定义请求、校验和默认值；公开 `RenderInput` 允许省略排版选项，内核只消费完整 `RenderRequest`。`src/render-options.ts` 定义两端运行选项及旧字段迁移规则。`src/pagination-report.ts` 是报告类型和跨环境校验的唯一来源；`src/errors.ts` 定义错误码、阶段及取消/超时错误。

这一层只表达语义，不暴露可被调用方长期持有和修改的 live layout DOM。

### Source Preparation

Element、DocumentFragment 与脚本输出共用 `rendered-snapshot.ts` 捕获 Canvas/表单状态。完整文档属性在每轮分页时恢复，避免 TOC 重排丢失 class、lang 或 dir。

脚本默认关闭。启用后，浏览器端使用没有 `allow-same-origin` 的 sandbox iframe，Node 端使用独立 Chromium 准备页面；两端运行同一准备协议：

1. 注册脚本异常、Promise rejection、资源失败和 ready timeout；
2. 等待 `load` 或调用方选择的 `html2pdf:ready`；
3. 为节点分配稳定 source ref；
4. 克隆文档并移除 script/iframe/object/embed、事件属性和 JavaScript URL；
5. 输出 inert Stable Snapshot。

浏览器和 Node 都消费这个结果，不在分页阶段再次执行输入脚本。

准备视口默认 800×600 CSS px，宿主通过 `scripts.viewport: { width, height }` 覆盖；尺寸必须为正整数，一次准备期间固定。该视口与 Physical Page 尺寸分别处理。请求 CSS 在首个输入脚本前安装，采用原生 adopted stylesheet 保持其在普通文档样式之后的顺序。快照保存最终 CSSOM，分页不再重复注入原始请求 CSS，移除的 stylesheet 不会复活。

受控准备前复用已有转换保留 Pageweft 页选择器和脚注扩展，捕获时从存活的 CSSOM 规则恢复语义。`@import` 仍须由宿主内联，保留警告或严格资源错误。直接传入的宿主 DOM 不具备修改前的规则来源记录：未修改的 stylesheet 保留原文；已有 CSSOM 修改时以浏览器当前规则为准，不能保证重建浏览器已丢弃的非原生扩展。

`src/browser/snapshot.ts` 共用节点替换与最终快照清理。Node 经 CDP 执行同一组自包含 DOM 函数，传入 JSON 编码的数据；浏览器直接调用。脚本关闭的输入、脚本结果与 fallback 均在进入内核前完成最终清理。Failure Policy 函数保留在宿主，只传递声明式决定。

### Failure Policy

Failure Policy 属于宿主代码，而不是分页内核的隐式全局 hook。它逐个接收结构化失败并返回：

- `abort`：终止；
- `continue`：保留可用快照并继续；
- `keep`：保留失败节点；
- `skip`：删除失败节点；
- `replace`：用声明式 HTML/CSS fallback 替换失败节点。

节点动作要求稳定 `sourceRef`；Document Failure 只能 abort/continue。策略具有独立超时，策略异常或无效返回值会终止任务。fallback 只应用一轮，不执行脚本，也不会递归进入 Failure Policy。

失败按事件顺序调用宿主，诊断中的 `action` 表示该事件的宿主决定。同一真实节点仅应用最后一个非 `abort` 决定；`abort` 立即终止。节点 identity 不因移除而复用。`keep/continue` 无需目标仍存在；最终 `skip/replace` 的目标原本缺失，或父子节点的结构决定相互冲突时，明确返回 `POLICY_FAILED`。历史失败不因资源后来恢复而自动抵销。

### Pagination Kernel

Desktop 接入增加两条明确的输出路径：`PaginatedViewResult.printDocument` 固定已排版 HTML/CSS 与目标位置；Node 的 `completePdf()` 校验宿主打印的 PDF 并写书签。独立 `renderPdf()` 仍管理自己的 Chromium。页边距模板由 browser/headless 共用，不在宿主各实现一份。

`src/browser/pagination/` 是核心深模块。它在真实 Chromium layout 中负责：

- print cascade 与页面几何；
- 普通块、文本、列表、表格和脚注 fragmentation；
- forced/avoid break、左右页补白和超高元素策略；
- 页面 DOM、warning、decision 与性能诊断。

输入输出 seam 是完整 `RenderRequest` 与 `PaginationReport`。内部 `PageWriter`、layout run、文本切分、脚注队列和表格网格不进入公共 API。

`source.ts` 负责输入 DOM、资源就绪和节点索引；`styles.ts` 安装分页样式；`paginator.ts` 组织单轮分片；`report.ts` 汇总诊断。`toc-pagination.ts` 在单轮接口上协调目录收敛并累计预算，直接消费类型化性能和页面几何。

### Browser Adapter

`PaginatedView` 在宿主容器内创建可访问的同源 iframe，加载内嵌分页 runtime，并返回 `pages`、`frame` 和 `report`。候选 iframe 在屏外测量，成功且仍是最新请求时发布。发布时保留候选 iframe 本身，移除旧节点，避免重新插入 iframe 导致其文档重载。

旧成功结果在新请求失败或取消时保持可用，其 DOM 在下一次成功替换或 `destroy()` 前有效。每个请求拥有 `RenderTask`；新请求主动取消旧任务，revision 再阻止过期发布。加载等待、脚本准备和策略等待响应取消并清理自己的监听和计时器。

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
| `pageweft` | Chromium 120+ | DOM pages/report | Web Platform |
| `pageweft/browser` | Chromium 120+ | DOM pages/report | Web Platform |
| `pageweft/node` | Node 20+ | PDF bytes/report | Node + puppeteer-core |
| `pageweft` bin | shell | PDF file/stdout + report | Node entry + filesystem |
| `dist/public/` | static host | Browser Studio | Browser entry only |

包根入口必须保持 browser-safe。任何 Node-only export 都只能出现在 `/node` 或 CLI bundle。

## 5. 生命周期与失败边界

- 共享 `RenderTask`：从入口开始计算总截止时间；取消结束外部等待，迟到创建的浏览器、context 或页面仍由创建方回收。
- PaginatedView：显式 `render(input, options)`；新请求取消旧请求；`destroy` 可重复调用并取消进行中的工作。
- Headless：每次调用拥有独立浏览器与 BrowserContext；signal 传给 Puppeteer launch，总超时覆盖启动、准备、布局和导出。
- 错误：公开错误具有稳定 `code` 和 `phase`；显式取消使用 `RenderAbortedError`，原始 signal reason 保存在 `cause`。已存在的准备、策略、TOC、headless timeout 和 superseded 错误类继续保留。
- Script timeout：正常情况下形成 `SCRIPT_TIMEOUT` 并交给 Failure Policy；若 sandbox 自身无法返回快照，则作为准备失败终止。
- Resource failure：带 source ref 时可 keep/skip/replace；没有 source ref 时只能 continue/abort。
- Chromium 不满足 120+：PaginatedView 和 Headless 都以 `UnsupportedBrowserError` fail fast。

## 6. 测试与发布门禁

测试按 seam 分层：

1. 纯 TypeScript 单元测试：请求模型、分页算法、Failure Policy、Chromium 版本边界；
2. 真实 Chromium 浏览器测试：npm browser import、静态 Studio 无 API 请求、脚本快照、fallback、timeout、latest-wins；
3. Node 测试：直接 PDF bytes/report、本地资源、脚本与策略；
4. CLI 测试：文件/stdin、覆盖保护、配置模块和退出码；
5. package 测试：打包 allowlist、临时消费者独立 npm 安装、包名导入、声明编译和已安装 CLI 导出；
6. Docs build / acceptance：独立文档站、HTML 与网址体验、下载包可运行。

构建、真实浏览器、PDF 字节、tarball 和独立文档站 是不同证据，不能互相替代。性能预算、截图差异、PDF 文本/链接与 10/100/500 页基准继续作为独立门禁演进。

tsup 与文档站 Vite 共用 `build/browser-runtime.ts`。嵌入 bundle 的传递依赖注册到 Vite watcher，内核修改会使嵌入模块失效并重载预览。验收在临时目录修改传递依赖，验证真实浏览器更新。测试运行产物，但类型检查引用源码契约；独立消费者测试额外检查实际发布声明。
