# 从同一份输入导出 PDF

Node 使用本机 Chromium 排版并打印 PDF。浏览器工作台可以预览内容和生成接入代码；真正的 PDF 导出在你运行 Node 或 CLI 的机器上完成。

<p><a href="#/playground">在工作台选择“Node PDF 导出”，下载可运行的 render.mjs →</a></p>

## Node API

先按“安装与使用”安装本地 tarball，保存以下内容为 `render.mjs`，执行 `node render.mjs`：

```js
import { writeFile } from "node:fs/promises"
import { renderPdf } from "pageweft/node"

const { bytes, report } = await renderPdf({
  html: '<h1>项目报告</h1><p>数据说明</p><h2>结果</h2><p>正文内容</p>',
  css: 'body { font: 16px/1.6 system-ui; }',
  marginMm: 18,
  toc: true
}, {
  baseDirectory: process.cwd(),
  timeoutMs: 600_000
})
await writeFile("report.pdf", bytes)
await writeFile("report.json", JSON.stringify(report, null, 2))
```

`renderPdf()` 返回 `{ bytes: Uint8Array, report: PaginationReport }`，不替宿主写文件，也不启动 HTTP 服务。第一参数中的 `html` 必填，其余默认值与浏览器一致；Node 额外支持 `printBackground`，默认 `true`。

| 第二参数 | 行为 |
| --- | --- |
| `executablePath` | 显式指定 Chrome/Chromium 可执行文件；省略时查找环境变量和常见安装路径 |
| `baseDirectory` | 允许相对资源读取的本地目录；未指定时不提供本地文件映射 |
| `baseUrl` | 绝对资源基址；不可与 baseDirectory 同时指定，不改变远程资源禁用策略 |
| `allowRemoteResources` | 默认 `false`；设为 `true` 才放行远程 HTTP(S) 资源 |
| `signal`、`timeoutMs` | 取消与整个任务时限，包含浏览器启动和 PDF 导出 |
| `onEvent` | 与浏览器共用阶段、分页进度、问题和结束事件；内部负责从 Chromium 转发 |
| `scripts`、`failurePolicy`、`failurePolicyTimeoutMs` | 与浏览器使用相同的准备和策略语义 |

## 图片、字体与相对路径

Electron 等宿主已有 `PaginatedView` 结果时，直接打印 `result.printDocument.html`，然后调用 `completePdf(bytes, result.printDocument)` 校验页数、尺寸并写入独立书签。该函数不启动浏览器，也不重新分页。见 [Desktop 接入](#/desktop)。

`renderPdf(input, { onEvent })` 的 `completed.result` 为 `"pdf"`，在 PDF 生成和后处理完成后发出。完成事件不含 PDF 字节，继续从 Promise 返回值取 `bytes`；保存文件成功后再向用户显示“导出完成”。具体事件字段见 [浏览器进度通知](#/browser)。

独立后处理可以使用 `completePdf(bytes, printDocument, metadata, { onEvent })`，没有 metadata 时传 `undefined`。该调用只报告自己的 `export` 阶段及结束结果，不重复报告之前的分页或宿主打印进度，也不知道之前的预览警告。宿主需要保留预览报告，并自行衔接打印、保存阶段。

```text
document/
  article.html
  images/chart.png
```

对 `<img src="./images/chart.png">`，将 `baseDirectory` 指向 `document`。文件与符号链接的最终路径都必须位于该目录内。默认不允许 `file:` URL；目录以外的资源应由调用方先复制进资源目录。

开启 `allowRemoteResources` 会允许输入内容请求远程 HTTP(S) 地址。远程资源、字体、浏览器版本和网络环境可能影响结果；对需要复现的文档，优先提供固定的本地资源。

## CLI 常用命令

```bash
# 文件输入，输出 PDF 和 JSON 报告
npx --no-install pageweft article.html -o article.pdf --report article.json

# 加入目录、页内链接和 PDF 书签
npx --no-install pageweft article.html --toc -o with-toc.pdf

# 从标准输入读取，显式给出相对资源目录
cat article.html | npx --no-install pageweft - --base-dir . -o from-stdin.pdf

# PDF 输出到 stdout；错误和进度写到 stderr
npx --no-install pageweft article.html -o - > streamed.pdf

# 外部 CSS、纸张和页边距
npx --no-install pageweft article.html --css print.css --format Letter --margin 18 -o letter.pdf
```

源码仓库中也可以先 `pnpm build`，再使用 `node dist/cli.js` 代替 `npx --no-install pageweft`。

| 选项 | 用途 |
| --- | --- |
| `--landscape` | 横向页面 |
| `--no-background` | PDF 不打印背景 |
| `--oversize scale` / `--oversize overflow` / `--oversize error` | 超高原子元素策略 |
| `--allow-remote` | 放行远程 HTTP(S) 子资源 |
| `--executable-path /path/to/chrome` | 指定 Chromium |
| `--force` | 允许覆盖已有输出 |
| `--scripts --script-ready signal --script-timeout 5000` | 启用脚本并等待 ready 事件 |
| `--scripts --error-policy continue` | 选择内置准备失败策略 |
| `--scripts --config pageweft.config.mjs` | 加载可信的本地 Failure Policy 模块 |

可用 `npx --no-install pageweft --help` 查看全部选项。

## CLI 退出码

| 退出码 | 含义 | 首先检查 |
| --- | --- | --- |
| `0` | 成功 | PDF 与 report |
| `1` | 参数或输入错误 | 输入文件、空 HTML、字段范围、输出覆盖 |
| `2` | 脚本准备或策略失败 | 准备错误、ready 信号、策略返回值 |
| `3` | 其他渲染错误 | Chromium 路径和版本、任务超时、目录错误 |

## 输出一致性的边界

预览页数、PDF 页数、目录目标和书签需要分别检查。不同 Chromium、字体和资源可能导致换行变化；浏览器成功预览不代替目标机器上的 PDF 验收。当前不承诺 PDF/UA、通用 `target-counter()`、多栏或真正增量布局。
