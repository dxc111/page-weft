# Pageweft

[![CI](https://github.com/dxc111/page-weft/actions/workflows/ci.yml/badge.svg)](https://github.com/dxc111/page-weft/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178c6?logo=typescript)](./tsconfig.json)
[![Node](https://img.shields.io/badge/Node.js-%3E%3D20-339933?logo=nodedotjs)](./package.json)

[English](./README.md) | **简体中文**

**HTML 文档排版、浏览器预览与 PDF 导出。**

Pageweft 是一个本地优先的 TypeScript 工具，将 HTML 与 CSS 组织成可阅读、可打印的文档，提供浏览器预览、Node PDF 接口和命令行导出，适合文章、书籍、技术参考与商务文档。名称由 Page（页面）与 Weft（纬线）组成，表达把文本、图片、表格和脚注组织成页面。

分页内核独立实现，使用 Chromium 的布局能力完成测量与分页，不依赖第三方分页库。浏览器和 Node 共享分页逻辑；PDF 由 Chromium 原生打印生成。项目采用 [MIT 许可证](LICENSE)。

| 使用方式 | 入口 | 输出 |
| --- | --- | --- |
| 在 Web 应用中嵌入分页预览 | `pageweft` 或 `pageweft/browser` | 分页 DOM、页数和诊断报告 |
| 在 Node 中生成 PDF | `pageweft/node` | PDF 字节和诊断报告 |
| 从文件或 stdin 导出 | `pageweft` CLI | PDF 文件或 stdout，可选 JSON 报告 |
| 交互试排 HTML/CSS 或公开网页 | 在线体验 | 浏览器内文档预览 |

## 快速开始

想先体验再接入，有源码仓库访问权限时可运行交互文档站：

```bash
git clone https://github.com/dxc111/page-weft.git
cd page-weft
pnpm install
pnpm dev
```

打开 [在线体验](http://127.0.0.1:6006/#/playground)：21 份文档按阅读与出版、业务文档、排版与接入分类，可按功能搜索。除了散文、书籍和报价单，还包括复杂列表、验收台账、长脚注、右侧批注、装订书稿、图册、已填写表单及动态周报。编辑 HTML/CSS 或导入公开网址，再复制或下载保留运行配置的浏览器／Node 接入代码。[功能覆盖与验收](docs/playground-coverage.md)及[示例来源](docs/example-sources.md)记录了使用方式与内容边界。

文档站还包含完整浏览器 API、Node/CLI、错误诊断、目录和脚本说明。构建可发布版本使用 `pnpm run build:docs`，独立产物 `docs/dist/` 包含文档、网址加载服务和同版本的 `public/downloads/pageweft.tgz`，访问者可下载后在自己的项目中安装。`pnpm run test:docs` 验证静态站及下载包的实际用法。

需要 Node.js 20+、pnpm 10，以及本机 Chrome/Chromium 120+。浏览器预览同样要求 Chromium 120+。Node 通过 `puppeteer-core` 使用已有浏览器，安装时不会下载浏览器。

当前 npm 包尚未发布。在上述源码目录的新终端中运行 CLI：

```bash
pnpm run build
printf '<h1>Hello, Pageweft</h1>' | node dist/cli.js - --base-dir . --output hello.pdf
```

找不到浏览器时，可设置 `CHROMIUM_EXECUTABLE_PATH`，或在 CLI 中传入 `--executable-path /path/to/chrome`。

在其他项目中使用库或 CLI 时，先在此仓库运行 `pnpm pack`，再安装生成的本地包：

```bash
npm install /path/to/pageweft-0.1.0.tgz
```

## 浏览器分页预览

在页面中准备一个 `#preview` 容器，然后通过 Vite 等支持 npm 包导入的构建工具使用浏览器入口。分页在宿主浏览器内完成，无需启动 Node 或 HTTP 渲染服务。

```ts
import { PaginatedView } from "pageweft"

const view = new PaginatedView(document.querySelector("#preview")!)
const result = await view.render({
  source: "<article><h1>Hello, Pageweft</h1><p>从 HTML 开始分页。</p></article>"
})

console.log(result.pageCount, result.report)
```

`source` 支持 HTML 字符串、`Element` 和 `DocumentFragment`。分页 CSS 在内部 iframe 中隔离。结果包含 `pages`、`frame`、`pageCount`、`report` 和可序列化的 `printDocument`；不再需要预览时调用 `view.destroy()` 释放视图。Canvas 会捕获为 PNG，普通表单保留当前值，完整 HTML 的 class/style/lang/dir 会保留。

只需提供内容；默认使用空 CSS、A4 纵向、14 mm 页边距和 `oversizeMode: "scale"`。Node 默认打印背景。显式传入非法纸张、页边距或未知字段会得到 `InputError`，其中 `issues` 给出输入字段位置。

内嵌样式和请求 CSS 中的媒体类型统一按 `print` 处理，包括 `<style media>`、嵌套 `@media` 和带 `not` 的查询。宽高、分辨率等媒体特性仍由运行环境决定。

连续调用 `render()` 时仅最新请求生效，旧 Promise 以 `PaginatedViewSupersededError` 结束，调用方应处理这一取消结果。新结果完成前保留上一份成功预览；失败或取消不会清空它。返回的 DOM 在下一次成功替换或 `destroy()` 前有效。`pageweft/browser` 是包根入口的显式别名。

两端在第二个参数接受 `baseUrl`、`signal`、`timeoutMs`、`scripts`、`failurePolicy` 和 `failurePolicyTimeoutMs`。总超时默认 10 分钟，从调用入口计时，覆盖输入准备、分页、目录重排，以及 Node 的浏览器启动与 PDF 导出：

```ts
const controller = new AbortController()
const pending = view.render({ source: html }, {
  signal: controller.signal,
  timeoutMs: 600_000
})
controller.abort("内容已更新")
await pending // 抛出 RenderAbortedError；cause 保留取消原因
```

`destroy()` 会取消正在进行的任务并移除视图，可以重复调用。取消会停止等待和回收渲染资源；宿主 Failure Policy 已启动的异步工作仍由宿主自行管理。

浏览器和 Node 的运行选项还接受 `onEvent(event)`，统一通知 `stage`、`progress`、`issue`、`completed`、`failed`、`cancelled`。分页进度提供当前轮次和页码；中途问题提供原因及处理决定。成功事件附最终警告摘要，失败和取消仍通过 Promise 拒绝。独立 PDF 后处理可使用 `completePdf(bytes, snapshot, metadata, { onEvent })`。完整字段及回调语义见 [进度、中途问题与完成通知](docs/content/browser.md#进度中途问题与完成通知)；宿主应在文件保存成功后再显示导出完成。

### 目录、页内导航与 PDF 书签

在 `view.render()` 或 `renderPdf()` 的请求中设置 `toc: true`，即可从可见的 `h1`、`h2`、`h3` 自动生成多级正文目录。预览仅显示分页内容；Node/CLI 导出的 PDF 包含目录内链和同层级书签。默认关闭。

需要自定义时，将 `toc` 改为选项对象：

```ts
toc: {
  selector: "h1,h2,h3,h4", // 自动收集的标题
  title: "章节目录",      // 自动目录标题，默认“目录”
  container: "#contents", // 可选，必须恰好匹配一个已有容器
  maxPasses: 8           // 最多重排轮数，默认 8，可设 1–20
}
```

没有指定 `container` 时，优先使用已有 `[data-pageweft-toc]` 或 `<nav role="doc-toc">`；否则在正文开头插入目录。可在封面后放置 `<nav data-pageweft-toc></nav>` 来决定插入位置。目录默认在结束后另起一页，样式可用普通 CSS 覆盖。

容器中已有 `a[href="#目标ID"]` 时，按作者目录处理，保留链接文字、排列顺序和嵌套 `ol/ul` 层级，并补上页码。容器中没有链接时才自动收集标题。标题已有 ID 会保留，缺少 ID 时自动生成；`data-pageweft-toc-exclude`、`hidden`、`aria-hidden="true"` 和 CSS 隐藏的标题不进入自动目录。

`result.report.toc` / `output.report.toc` 返回 `{ entries, passes }`。每项包含 `id`、`title`、`level`、`page`、`pageLabel` 和 `children`。`page` 是从 1 开始、包含封面和目录的物理 PDF 页号；`pageLabel` 是目录显示的逻辑标签，跟随 `numbering` / `sections` 的罗马编号、前缀及章节重启，未编号页为空。未配置逻辑编号时显示物理页号；不解析任意自定义 CSS counter。目录样式可使用 `[data-pageweft-toc-label]`、`[data-pageweft-toc-leader]`、`[data-pageweft-page-number]`；最后一个属性由引擎管理。

目录本身可以跨页。引擎回填页码后重新分页，直到目标页号与总页数稳定，所有轮次共享时间和操作预算。重复 ID、无效选择器/容器会报 `TOC_INVALID_INPUT`，失效目标报 `TOC_MISSING_TARGET`，振荡或超出轮数报 `TOC_NOT_CONVERGED`。不支持通用 CSS `target-counter()`、`target-text()`、`leader()` 或跨文档目标。

需要独立 PDF 书签时使用 `outline: true`，收集 `h1–h6` 而不添加目录页；结果为 `report.outline`。`outline: false` 保留目录但关闭书签。`toc` 和 `outline` 都接受 `titleAttribute`、`levelAttribute`，用于项目元数据标题与任意正整数层级。

### Desktop 预览与打印

```ts
const result = await view.render({
  source: html,
  format: "A5",
  marginMm: 20,
  outline: true,
  pageTemplate: {
    header: "<span>项目标题</span>",
    footer: '<span data-pageweft-page></span> / <span data-pageweft-pages></span>'
  },
  resourceMode: "error",
  minScale: 0.65
})
const snapshot = result.printDocument
// 宿主直接打印 snapshot.html，之后调用 pageweft/pdf 的 completePdf(bytes, snapshot)。
```

`pageTemplate` 在预览与 PDF 中使用同一份 DOM，可包含 Logo。模板位于页面上下边距内；超出边距报错，不依赖浏览器的原生 margin-box 支持。使用 CSS 自定义布局；`--pageweft-page-number-style` 支持罗马数字、中文等计数样式，`firstPage` 可覆盖封面模板。

`printDocument` 在预览销毁后仍然有效，宿主无需重新分页。`completePdf()` 验证实际 PDF 页数、纸张尺寸并添加书签，不启动 Chrome。外部资源仍须由宿主保持可访问且版本稳定。完整 Electron 示例、资源基址与失败契约见 [Desktop 接入](docs/desktop-integration.md)。

### 封面、前置页与正文编号

```ts
const result = await view.render({
  source: '<section id="cover">书名</section><nav id="toc"></nav><main id="body"><h1>第一章</h1>正文</main>',
  numbering: { style: "decimal", start: 1 },
  sections: [
    { from: "#cover", numbering: false, pageTemplate: { header: "", footer: "" } },
    { from: "#toc", numbering: { style: "lower-roman", start: 1 } },
    { from: "#body", numbering: { start: 1 } }
  ],
  toc: { container: "#toc" },
  pageTemplate: { footer: '<span data-pageweft-page></span>' }
})
```

每个 `from` 必须按文档顺序唯一匹配一个可见块元素，不能位于表格单元格内；该元素从新页开始。规则从这一页持续到下一节。`numbering: false` 不参与计数；隐藏模板只控制显示，仍参与编号。未指定节编号时继承上一节；指定对象时默认十进制、空前缀，省略 `start` 则继续上一编号。`prefix: "A-"` 可生成附录标签 `A-1`。格式支持 `decimal`、`lower-roman`、`upper-roman`、`cjk-ideographic`。

页脚、目录及 PDF 阅读器共用逻辑标签；目录保留前缀，不包含模板外围的“第…页”或总页数。`report.pageLabels` 和 `printDocument.pageLabels` 提供物理页 `page`、节索引 `section`、逻辑数值 `number`、标签 `label`、节内物理序号 `sectionPage` 和节的实际页数 `sectionPages`；未编号页为 `number: null, label: ""`。书签和链接仍按物理页定位。

模板占位符：`data-pageweft-page` 为逻辑标签，`data-pageweft-pages` 为文档物理总页数，`data-pageweft-physical-page` 为物理序号，`data-pageweft-section-page` / `data-pageweft-section-pages` 为节内序号 / 实际总页数。节模板覆盖全局模板；节的 `firstPage` 只覆盖该节第一页。省略 `numbering` 与 `sections` 保留原有 CSS 计数器行为；显式编号时使用上述文本标签。

宿主打印后调用 `import { completePdf } from "pageweft/pdf"`，即可写入 PDF 页标签并验证物理页与书签；此入口不引入浏览器启动器。Node 的 `renderPdf()` 自动完成此步骤。

需要严格输出时设置 `resourceMode: "error"`，坏图、加载失败的字体、生效的 CSS 背景（含伪元素与页面模板）和未内联的外部样式表会阻止渲染。背景按 URL 去重并等待解码；`image-set()` 只检查当前密度选中的资源。默认 `warn` 保持兼容。未转换的 `iframe/object/embed` 仍会安全移除，新增 `CONTENT_MEDIA_REMOVED` 诊断；严格资源模式会拒绝这类内容。请预先提供静态封面、标题和链接。输入脚本即使显式启用，准备环境也不允许加载子框架或 object。

`oversizeMode: "error"` 禁止强制缩放或溢出；`minScale` 可限制默认 scale 模式的最低比例，低于下限报 `CONTENT_OVERSIZE`。未设置时保留原有缩放行为。

### 命名页面与混合纸张

直接使用 CSS `page` 与 `@page`，无需增加宿主配置：

```ts
const result = await view.render({
  source: '<section class="cover">封面</section><main class="body"><h1>正文</h1>' +
    '<section class="wide"><h2>横向附表</h2><table>...</table></section><p>继续正文</p></main>',
  css: `
    @page { size: A5; margin: 16mm; }
    @page cover { margin: 0; background-color: #e8eff5; }
    @page body:left { margin-left: 14mm; margin-right: 20mm; }
    @page body:right { margin-left: 20mm; margin-right: 14mm; }
    @page wide { size: A4 landscape; margin: 12mm; }
    .cover { page: cover; }
    .body { page: body; }
    .wide { page: wide; }
  `
})
console.log(result.report.diagnostics.pageGeometry.pages)
// 每个物理页的 { page, name, width, height, margins }，长度单位 mm
```

相邻同名块可共页，名称变化才强制换页；嵌套块结束后恢复父级页型。支持 `:first/:left/:right/:blank`、组合选择器、选择器列表、优先级与 `!important`。`:first` 指文档物理第一页；左右页目前按从右页开始的 LTR 顺序交替。补空白页使用父级页型，续脚注移到后续内容页。页型中的 `@footnote` 分隔线、间距等也按页匹配。

每页在测量正文前确定尺寸与边距；预览、HTML 模板、TOC、书签和实际 PDF 使用同一几何。`printDocument.pageSizes` 按物理页提供 `{ widthMm, heightMm }`，宿主应完整传给 `completePdf()`；旧 `widthMm/heightMm` 保留默认纸张值，不能用来推断混合文档的每页尺寸。Playground 的「命名页面」用例可以直接体验并复制代码。

混合尺寸打印需要宿主支持：已在 Chromium 152 验证；Electron 30 / Chromium 124 的混合尺寸 PDF 无法通过校验，会报 `RENDER_FAILED`，同尺寸命名页不受此限制。请使用 [Electron 验收脚本](scripts/electron-smoke.cjs) 的 `--mixed-pages` 检查实际打印内核。

命名页不隐含页码重置或节模板切换，这些继续使用 `numbering` / `sections`。尚未支持页组 `:nth()`、RTL/竖排页序、`@layer` 页规则级联以及任意页框 border/padding；flex/grid 和表格内部的页型切换也不属于当前分片能力。来源与验收范围见[命名页面实现记录](docs/named-pages-implementation.md)。

### 脚本与失败处理

浏览器脚本默认不执行。确需执行输入脚本时，应显式启用，并由宿主代码决定失败后的行为：

```ts
const result = await view.render({
  source: html,
  css
}, {
  scripts: { enabled: true, ready: "signal", timeoutMs: 5_000 },
  failurePolicy: failure => {
    if (failure.code === "RESOURCE_ERROR" && failure.sourceRef) {
      return {
        action: "replace",
        fragment: { html: "<p class='asset-fallback'>资源不可用</p>" }
      }
    }
    if (failure.code === "SCRIPT_TIMEOUT") return { action: "continue" }
    return { action: "abort" }
  }
})
```

`ready: "signal"` 要求输入脚本派发 `html2pdf:ready` 事件。输入脚本在浏览器端的 sandbox iframe 或 Node 端的独立准备页面中执行一次，随后生成移除脚本、事件属性及可执行 URL 的 Stable Snapshot，再交给分页内核。Failure Policy 支持 `abort`、`continue`、`keep`、`skip` 和带声明式 HTML/CSS 的 `replace`；fallback 不会再次执行脚本或递归触发策略。

两端准备视口默认 800×600 CSS px，可用 `scripts.viewport: { width: 1024, height: 768 }` 覆盖。请求 CSS 在脚本执行前生效；脚本修改或移除后的 stylesheet 状态进入快照。同一节点多次失败仍逐事件回调和记录诊断，最后一个非 `abort` 决定只应用一次；任意 `abort` 立即终止。输入脚本必须可信，准备 realm 不提供对同 realm 主动篡改的完整性保护。

浏览器请求中的旧 `scripts`、`failurePolicy`、`failurePolicyTimeoutMs` 字段仍可使用，类型声明已标记为 deprecated。同一选项同时出现在请求与第二参数时会报输入错误；迁移时将旧字段移到第二参数即可。

公开错误继承 `PageweftError`，提供 `code`、`phase`、`message` 和可选 `cause`。输入、准备、策略、取消和超时分别使用 `INPUT_INVALID`、`PREPARATION_FAILED`、`POLICY_FAILED`、`RENDER_ABORTED`、`RENDER_TIMEOUT`；被新预览取代使用 `RENDER_SUPERSEDED`。现有 `SourcePreparationError`、`FailurePolicyError`、`TocError` 和 `HeadlessRenderTimeoutError` 类继续保留。

## Node PDF 接口

Node 的 `renderPdf()` 负责 headless 渲染并返回字节与报告，`completePdf()` 负责宿主已打印的 PDF；均不替调用方写文件或启动 HTTP 服务：

```ts
import { writeFile } from "node:fs/promises"
import { renderPdf } from "pageweft/node"

const output = await renderPdf({
  html: "<article><h1>Hello</h1></article>"
}, {
  baseDirectory: process.cwd()
})

await writeFile("article.pdf", output.bytes)
console.log(output.report)
console.log(output.report.diagnostics.pageOverflow.count)
console.log(output.report.diagnostics.performance.operations)
```

浏览器和 Node 共享并导出 `PaginationReport`、`PaginationDiagnostics`、`PaginationPerformance`、`PageGeometry` 和 `PageLayout` 类型。运行时报告会经过结构校验，无效数据抛出 `REPORT_INVALID`；不会被降级为成功的空报告。

Node 与浏览器入口共享输入快照、Failure Policy 和分页语义；最终像素仍可能因 Chromium 版本、字体和宿主资源不同而变化。Node 默认阻止远程 HTTP(S) 子资源；相对资源只可读取 `baseDirectory` 内文件。需要远程资源时，在第二个参数中设置 `allowRemoteResources: true`；`scripts`、`failurePolicy`、`timeoutMs` 和 `signal` 也通过第二个参数传入。

## CLI

在已安装本地包的项目中运行以下命令。源码目录中可将 `npx --no-install pageweft` 替换为 `node dist/cli.js`。CLI 直接调用 Node 接口导出 PDF：

```bash
npx --no-install pageweft article.html
npx --no-install pageweft article.html -o article.pdf --report article.report.json
npx --no-install pageweft article.html --toc -o article-with-toc.pdf
cat article.html | npx --no-install pageweft - --base-dir . --output article.pdf
```

常用选项：

- `--css print.css`：附加样式；
- `--format A4|A5|Letter|Legal`、`--margin 14`、`--landscape`；
- `--oversize scale|overflow|error`、`--no-background`；
- `--toc`：生成正文目录、目录内链和 PDF 书签；
- `--allow-remote`：显式允许远程子资源；
- `--scripts --script-ready load|signal --script-timeout 5000`：执行输入脚本；
- `--scripts --error-policy abort|continue|skip`：选择内置失败策略；
- `--scripts --config pageweft.config.mjs`：显式加载导出 `failurePolicy` 的可信本地 ESM；
- `--executable-path /path/to/chrome`：指定浏览器；
- `--force`：覆盖已有输出。

CLI 默认拒绝覆盖文件。退出码 `1` 表示参数/输入错误，`2` 表示输入准备或 Failure Policy 失败，`3` 表示浏览器启动或 PDF 导出失败。PDF 可写到 stdout；进度和错误始终写 stderr。

## 开发者文档与在线体验

站点代码位于 `docs/`，是独立 pnpm 工作区包。它支持 HTML 编辑、公开网址导入、文档排版预览、结构化报告与可复制的浏览器 / Node 接入代码。站点默认进入在线体验，开发者文档入口暂时隐藏。

```bash
pnpm --dir docs dev
pnpm --dir docs build
pnpm --dir docs start
pnpm run test:docs
```

默认开发地址为 `http://127.0.0.1:6006/`。将 `docs/dist/` 独立复制到服务器后执行 `HOST=0.0.0.0 PORT=8080 node server.mjs`，无需 node_modules。只托管 `public/` 可以体验 HTML；网址模式需要 Node 服务。详细部署方式见 [docs/README.md](docs/README.md)。

SDK 原有 `dist/public/` Studio 仍作为包内最小浏览器入口保留。

## 本地开发与验证

```bash
pnpm install
pnpm run typecheck
pnpm test
pnpm run build
pnpm run test:browser
pnpm run test:node
pnpm run test:package
pnpm run build:docs
pnpm run test:docs
```

`pnpm check` 串行执行以上 SDK 与文档验证。测试覆盖分页内核、浏览器预览、脚本快照、Failure Policy、Node PDF、CLI 和打包后使用。包验收会在临时消费者目录独立安装 tarball 及依赖，按包名导入并检查声明、执行已安装 CLI；需要 npm registry 可达。浏览器验收包含取消的多个阶段、失败保留旧预览和 Vite 内核依赖更新。

生产源码位于 `src/`，`dist/` 由 tsup 生成；打包包含 `dist/`、包清单、README 和许可证。`build/browser-runtime.ts` 统一 tsup 与 Vite 的内嵌 runtime 构建，内核文件变更会重载独立文档站的预览。

## 能力边界

当前已覆盖普通块、按字素边界切分文本、列表延续、表格行组、超高富文本单元格和嵌套表格、脚注、右侧定位批注（可与脚注共存）、命名 `@page` 与物理页伪类、混合纸张及逐页边距、强制分页及相邻块 avoid、超高元素策略、多级目录、独立 PDF 书签、固定页眉页脚、打印快照和分页诊断。

flex/grid 内部分片、命名页组、随章节变化的页眉页脚（running content）、交叉引用、多栏、竖排、PDF/UA 与真正增量布局仍不完整。复杂文档应使用实际 HTML、字体和资源验证分页结果；完整需求状态见[分页需求](docs/pagination-requirements.md)。

脚本 sandbox 能隔离 DOM 权限，但不是抵御 CPU/内存耗尽的多租户安全边界；CLI 配置模块作为宿主代码运行，只能加载可信文件。

## 进一步阅读

- [分层架构](docs/architecture.md)：模块职责、公开入口和生命周期。
- [DX 升级与迁移](docs/dx-upgrade.md)：本次变更分组、兼容规则与验证边界。
- [Desktop 接入](docs/desktop-integration.md)：同一预览结果打印、页眉页脚、书签、资源与内容边界。
- [浏览器预览与 PDF 导出分离](docs/adr/0001-separate-browser-preview-from-headless-export.md)：设计决策与约束。
- [开源方案对比](docs/html-to-pdf-open-source-research.md)：不同渲染与分页方案的适用场景。

## AI-Native 工程规范与导航

- [`CLAUDE.md`](./CLAUDE.md)：Claude Code 快速入口、验证门禁与按主题渐进式文档路由。
- [`AGENTS.md`](./AGENTS.md)：分层依赖法则、公开入口边界与测试规范。
- [`GLOSSARY.md`](./GLOSSARY.md) / [`CONTEXT.md`](./CONTEXT.md)：统一领域语言词典。
- 姊妹项目：[**Unweft**](https://github.com/dxc111/unweft)（纯 Rust + WebAssembly 本地 PDF 结构化逆向解析引擎）。
