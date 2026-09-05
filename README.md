# Pageweft

**把 HTML 排成可预览、可导出的分页文档。**

Pageweft 是一个本地优先的 TypeScript 工具，提供浏览器分页预览、Node PDF 接口和命令行导出，适合文章、报告及图文混排文档。名称由 Page（页面）与 Weft（纬线）组成，表达把文本、图片、表格和脚注组织成页面。

分页内核独立实现，使用 Chromium 的布局能力完成测量与分页，不依赖第三方分页库。浏览器和 Node 共享分页逻辑；PDF 由 Chromium 原生打印生成。项目采用 [MIT 许可证](LICENSE)。

| 使用方式 | 入口 | 输出 |
| --- | --- | --- |
| 在 Web 应用中嵌入分页预览 | `pageweft` 或 `pageweft/browser` | 分页 DOM、页数和诊断报告 |
| 在 Node 中生成 PDF | `pageweft/node` | PDF 字节和诊断报告 |
| 从文件或 stdin 导出 | `pageweft` CLI | PDF 文件或 stdout，可选 JSON 报告 |
| 交互试排 HTML/CSS | Pageweft Studio | 浏览器内分页预览 |

## 快速开始

需要 Node.js 20+、pnpm 10，以及本机 Chrome/Chromium 120+。浏览器预览同样要求 Chromium 120+。Node 通过 `puppeteer-core` 使用已有浏览器，安装时不会下载浏览器。

当前 npm 包尚未发布，可从源码运行：

```bash
git clone https://github.com/dxc111/html2pdf.git
cd html2pdf
pnpm install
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
  source: "<article><h1>Hello, Pageweft</h1><p>从 HTML 开始分页。</p></article>",
  css: "article { font: 16px/1.7 serif }",
  format: "A4",
  landscape: false,
  marginMm: 14,
  oversizeMode: "scale"
})

console.log(result.pageCount, result.report)
```

`source` 支持 HTML 字符串、`Element` 和 `DocumentFragment`。分页 CSS 在内部 iframe 中隔离。结果包含 `pages`、`frame`、`pageCount` 和 `report`；不再需要预览时调用 `view.destroy()` 释放视图。

内嵌样式和请求 CSS 中的媒体类型统一按 `print` 处理，包括 `<style media>`、嵌套 `@media` 和带 `not` 的查询。宽高、分辨率等媒体特性仍由运行环境决定。

连续调用 `render()` 时仅最新请求生效，旧 Promise 以 `PaginatedViewSupersededError` 结束，调用方应处理这一取消结果。`pageweft/browser` 是包根入口的显式别名。

### 目录、页内导航与 PDF 书签

在 `view.render()` 或 `renderPdf()` 的请求中设置 `toc: true`，即可从可见的 `h1`、`h2`、`h3` 自动生成多级目录。浏览器预览增加可折叠导航；Node/CLI 导出的 PDF 包含目录内链和同层级书签。默认关闭。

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

`result.report.toc` / `output.report.toc` 返回 `{ entries, passes }`。每项包含 `id`、`title`、`level`、`page`、`pageLabel` 和 `children`。**页码是从 1 开始、包含封面和目录的物理 PDF 页号**，暂不跟随自定义 CSS counter、罗马页码或章节重置。目录样式可使用 `[data-pageweft-toc-label]`、`[data-pageweft-toc-leader]`、`[data-pageweft-page-number]`；最后一个属性由引擎管理。

目录本身可以跨页。引擎回填页码后重新分页，直到目标页号与总页数稳定，所有轮次共享时间和操作预算。重复 ID、无效选择器/容器会报 `TOC_INVALID_INPUT`，失效目标报 `TOC_MISSING_TARGET`，振荡或超出轮数报 `TOC_NOT_CONVERGED`。不支持通用 CSS `target-counter()`、`target-text()`、`leader()` 或跨文档目标。

### 脚本与失败处理

浏览器脚本默认不执行。确需执行输入脚本时，应显式启用，并由宿主代码决定失败后的行为：

```ts
const result = await view.render({
  source: html,
  css,
  format: "A4",
  landscape: false,
  marginMm: 14,
  oversizeMode: "scale",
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

`ready: "signal"` 要求输入脚本派发 `html2pdf:ready` 事件。输入脚本只在 sandbox iframe 中执行一次，随后生成移除脚本、事件属性及可执行 URL 的 Stable Snapshot，再交给分页内核。Failure Policy 支持 `abort`、`continue`、`keep`、`skip` 和带声明式 HTML/CSS 的 `replace`；fallback 不会再次执行脚本或递归触发策略。

## Node PDF 接口

Node 入口只负责 headless 渲染并返回字节与报告，不替调用方写文件或启动 HTTP 服务：

```ts
import { writeFile } from "node:fs/promises"
import { renderPdf } from "pageweft/node"

const output = await renderPdf({
  html: "<article><h1>Hello</h1></article>",
  css: "h1 { color: navy }",
  format: "A4",
  landscape: false,
  printBackground: true,
  marginMm: 14,
  oversizeMode: "scale"
}, {
  baseDirectory: process.cwd(),
  executablePath: process.env.CHROMIUM_EXECUTABLE_PATH
})

await writeFile("article.pdf", output.bytes)
console.log(output.report)
```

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
- `--format A4|Letter|Legal`、`--margin 14`、`--landscape`；
- `--oversize scale|overflow`、`--no-background`；
- `--toc`：生成正文目录、目录内链和 PDF 书签；
- `--allow-remote`：显式允许远程子资源；
- `--scripts --script-ready load|signal --script-timeout 5000`：执行输入脚本；
- `--scripts --error-policy abort|continue|skip`：选择内置失败策略；
- `--scripts --config pageweft.config.mjs`：显式加载导出 `failurePolicy` 的可信本地 ESM；
- `--executable-path /path/to/chrome`：指定浏览器；
- `--force`：覆盖已有输出。

CLI 默认拒绝覆盖文件。退出码 `1` 表示参数/输入错误，`2` 表示输入准备或 Failure Policy 失败，`3` 表示浏览器启动或 PDF 导出失败。PDF 可写到 stdout；进度和错误始终写 stderr。

## 静态 Studio 与 Storybook

构建后的 `dist/public/` 是 Pageweft Studio，可将该目录作为站点根目录交给静态文件服务器托管。它支持编辑 HTML/CSS、调整纸张与页边距、勾选“生成目录”并查看分页 DOM。Storybook 提供接口文档和分页样稿，包括自动目录与作者目录，默认开发地址为 `http://localhost:6006`：

```bash
pnpm storybook
pnpm run build:storybook
```

## 本地开发与验证

```bash
pnpm install
pnpm run typecheck
pnpm test
pnpm run build
pnpm run test:browser
pnpm run test:node
pnpm run test:package
pnpm run build:storybook
```

`pnpm check` 串行执行以上验证。测试覆盖分页内核、浏览器预览、脚本快照、Failure Policy、Node PDF、CLI 和打包后使用。生产源码位于 `src/`，`dist/` 由 tsup 生成；打包包含 `dist/`、包清单、README 和许可证。

## 能力边界

当前已覆盖普通块、按字素边界切分文本、列表延续、表格行组、脚注、常用 `@page`、`:first` 页边距覆盖、强制分页、超高元素策略、多级目录、目录导航、PDF 书签和分页诊断。

flex/grid 内部分片、命名页面、随章节变化的页眉页脚（running content）、交叉引用、多栏、竖排、PDF/UA 与真正增量布局仍不完整。复杂文档应使用实际 HTML、字体和资源验证分页结果；完整需求状态见[分页需求](docs/pagination-requirements.md)。

脚本 sandbox 能隔离 DOM 权限，但不是抵御 CPU/内存耗尽的多租户安全边界；CLI 配置模块作为宿主代码运行，只能加载可信文件。

## 进一步阅读

- [分层架构](docs/architecture.md)：模块职责、公开入口和生命周期。
- [浏览器预览与 PDF 导出分离](docs/adr/0001-separate-browser-preview-from-headless-export.md)：设计决策与约束。
- [开源方案对比](docs/html-to-pdf-open-source-research.md)：不同渲染与分页方案的适用场景。
