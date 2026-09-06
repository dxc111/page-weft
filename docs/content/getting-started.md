# 从一次预览开始

Pageweft 把 HTML/CSS 排成可阅读的页面。浏览器接口返回分页 DOM，Node 和 CLI 返回 PDF；两端共享分页语义。

<p><a href="#/playground">打开交互工作台 →</a></p>

无需安装就能选择长文章、目录、表格和脚注样例，在文件标签中编辑 HTML/CSS，调整纸张并运行。切换“诊断报告”查看完整结果；点击“接入项目”，复制或下载与当前输入一致的浏览器／Node 代码。小屏可在“编辑内容”和“查看预览”之间切换。

选择“从网址加载”，输入公开网页地址后点击“加载并分页”。导入静态 HTML 与全部外部样式表，随后可继续编辑。登录页面、依赖 JavaScript 生成正文的页面和反爬页面可能无法导入；此时可以粘贴 HTML。网址会交给本站服务端请求，HTML 输入则在浏览器中分页。

体验环境要求 **Chrome / Edge / Chromium 120+**。工作台不提供服务器 PDF 转换；下载的 Node 代码在自己的电脑或服务器运行。

## 1. 在本地体验文档站

源码仓库需要访问权限。只体验或接入 API 时，可以使用下方的文档站安装包，无需克隆仓库。

```bash
git clone https://github.com/dxc111/page-weft.git
cd page-weft
pnpm install
pnpm dev
```

打开终端显示的地址，默认是 `http://localhost:6006`。运行文档站需要 Node.js 20.19+、pnpm 10；浏览器示例无需先构建 `dist/`。

## 2. 安装到自己的项目

当前包尚未发布到 npm registry。完整发布文档站提供 <a href="./downloads/pageweft.tgz" download="pageweft.tgz">与本站匹配的安装包</a>，下载后可直接安装：

```bash
npm install ./pageweft.tgz
```

如果正在运行源码开发模式，先在源码仓库生成 tarball：

```bash
pnpm pack
```

然后在自己的项目中安装生成的包：

```bash
npm install /absolute/path/to/pageweft-0.1.0.tgz
```

包不会下载 Chromium。只有 Node／CLI 导出需要本机 Chrome 或 Chromium；找不到时指定 `executablePath` 或环境变量 `CHROMIUM_EXECUTABLE_PATH`。

## 3. 接入浏览器

将下面代码放进支持 npm 导入的前端项目。HTML 中提供预览容器：

```html
<div id="preview"></div>
```

```ts
import { PaginatedView } from "pageweft/browser"

const container = document.querySelector("#preview")
if (!container) throw new Error("缺少预览容器")

const view = new PaginatedView(container)
const result = await view.render({
  source: "<h1>Hello, Pageweft</h1><p>第一份分页文档。</p>",
  css: "body { font: 16px/1.6 system-ui; }"
})
console.log(result.pageCount, result.report)

// 在组件卸载或页面不再使用预览时调用：
// view.destroy()
```

`pageweft` 与 `pageweft/browser` 等价。浏览器入口不依赖 Puppeteer，也不请求 Node 渲染服务。原生浏览器不能直接解析 npm 包名；在无构建工具的静态页面中，可把包内的 `dist/index.js` 复制为静态资源，改用相对 URL 导入。

## 4. 导出第一份 PDF

安装包后保存为 `render.mjs`：

```js
import { writeFile } from "node:fs/promises"
import { renderPdf } from "pageweft/node"

const output = await renderPdf({ html: "<h1>Hello, PDF</h1>" })
await writeFile("hello.pdf", output.bytes)
console.log(`${output.report.pageCount} pages`)
```

```bash
node render.mjs
```

或者直接使用 CLI：

```bash
printf '<h1>Hello, PDF</h1>' > article.html
npx --no-install pageweft article.html -o article.pdf --report article.report.json
```

已有同名输出文件时，CLI 会拒绝覆盖；确认覆盖才使用 `--force`。

## 接下来

- <a href="#/docs/browser">浏览器 API</a>：完整参数、结果与 DOM 生命周期。
- <a href="#/docs/node">Node 与 CLI</a>：本地资源、PDF 输出和错误退出码。
- <a href="#/docs/recipes">目录与脚本</a>：目录导航、脚注、脚本准备和 fallback。
- <a href="#/docs/diagnostics">错误与诊断</a>：取消、超时、字段定位及报告解释。
- <a href="#/docs/deployment">文档与发布</a>：贡献方式、验证命令和静态部署。
