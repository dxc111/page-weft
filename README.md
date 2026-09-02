# html2pdf-studio

一个本地优先、MIT 许可的 HTML 分页与 PDF 导出包。分页内核为本项目独立实现；没有复制 Paged.js 的接口或内部结构，也不依赖第三方分页库。

生产源码统一为 TypeScript。npm 包中的 JavaScript 全部位于 `dist/`，由 tsup 构建生成。

## 安装与运行要求

```bash
npm install html2pdf-studio
```

- 浏览器预览：Chromium 120+；
- Node/CLI：Node.js 20+，以及本机 Chrome/Chromium；
- Node 入口使用 `puppeteer-core`，不会下载或捆绑浏览器。

## 浏览器分页预览

浏览器入口直接在宿主浏览器内完成分页，结果是 DOM 页面。它不调用 CLI、Node 服务或任何 `/api/render` 接口，也不把浏览器预览伪装成 PDF。

```ts
import { PaginatedView } from "html2pdf-studio"

const view = new PaginatedView(document.querySelector("#preview")!)
const result = await view.render({
  source: document.querySelector("#article")!,
  css: "article { font: 16px/1.7 serif }",
  format: "A4",
  landscape: false,
  marginMm: 14,
  oversizeMode: "scale"
})

console.log(result.pageCount, result.report)
view.destroy()
```

`source` 可为 HTML 字符串、`Element` 或 `DocumentFragment`。视图位于内部 iframe，分页 CSS 不会清空或污染宿主页面。连续调用 `render()` 时仅最新请求生效，旧 Promise 以 `PaginatedViewSupersededError` 结束。名称刻意避开 Electron 的 `BrowserView`；`html2pdf-studio/browser` 是包根入口的显式别名。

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
    if (failure.code === "RESOURCE_ERROR") {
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
import { renderPdf } from "html2pdf-studio/node"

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

Node 与浏览器入口共享输入快照、Failure Policy 和分页语义；最终像素仍可能因 Chromium 版本、字体和宿主资源不同而变化。Node 默认阻止远程 HTTP(S) 子资源；相对资源只可读取 `baseDirectory` 内文件。

## CLI

CLI 直接调用 Node headless adapter，不启动服务：

```bash
npx html2pdf-studio article.html
npx html2pdf-studio article.html -o article.pdf --report article.report.json
cat article.html | npx html2pdf-studio - --base-dir . --output article.pdf
```

常用选项：

- `--css print.css`：附加样式；
- `--format A4|Letter|Legal`、`--margin 14`、`--landscape`；
- `--oversize scale|overflow`、`--no-background`；
- `--allow-remote`：显式允许远程子资源；
- `--scripts --script-ready load|signal --script-timeout 5000`：执行输入脚本；
- `--error-policy abort|continue|skip`：选择内置失败策略；
- `--config html2pdf.config.mjs`：显式加载导出 `failurePolicy` 的可信本地 ESM；
- `--executable-path /path/to/chrome`：指定浏览器；
- `--force`：覆盖已有输出。

CLI 默认拒绝覆盖文件。退出码 `1` 表示参数/输入错误，`2` 表示输入准备或 Failure Policy 失败，`3` 表示浏览器启动或 PDF 导出失败。PDF 可写到 stdout；进度和错误始终写 stderr。

## 静态 Studio 与 Storybook

`dist/public/` 是完全静态的浏览器 Studio，可由任意静态文件服务器托管；页面仍只使用宿主浏览器分页，不需要 CLI 服务。Storybook 维护安装说明、接口语义和分页验收样稿：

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
pnpm run test:package
pnpm run build:storybook
```

`pnpm check` 串行执行完整门禁。真实浏览器验收覆盖 `PaginatedView` 独立运行、脚本稳定快照、Failure Policy、latest-wins、Node PDF、CLI 与打包后 CLI。`npm pack`/`pnpm pack` 只包含 `dist/`、README 和许可证。

## 能力边界

当前已覆盖普通块、grapheme 安全文本切片、列表延续、表格行组、脚注、常用 `@page`、`:first` 页边距覆盖、forced break、超高元素策略和分页诊断。flex/grid 内部分片、named pages、running content、交叉引用、多栏、竖排、PDF/UA 与真正增量布局仍不完整，详见[架构](docs/architecture.md)与[分页需求](docs/pagination-requirements.md)。

脚本 sandbox 能隔离 DOM 权限，但不是抵御 CPU/内存耗尽的多租户安全边界；CLI 配置模块作为宿主代码运行，只能加载可信文件。
