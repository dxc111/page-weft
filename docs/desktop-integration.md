# Desktop 接入与 DX 契约

目标：同一份内容在宿主中完成分页预览，再直接打印该排版结果。宿主负责业务内容组织、编辑器节点和交互组件的静态转换；Pageweft 根据通用 HTML/CSS 负责分页、页边距模板、目标位置和诊断。

## 职责划分

- **Pageweft**：处理标准块流、Grid/Flex、表格、图片/SVG、分页约束和资源失败策略，不识别宿主的私有类名、节点类型或引用数据库。
- **宿主 Adapter**：将专有多栏/表格/引用节点转为 HTML/CSS，完成图表快照、引用样式生成、外部样式内联、自定义协议注册及文件保存。
- **测试归属**：SDK 回归使用自包含 HTML/CSS，通过公开接口验证通用行为；依赖具体产品代码、私有资源或资料库的端到端用例由宿主仓库维护。宿主升级时可以用候选 SDK 构建产物运行这些用例，SDK 测试不反向依赖宿主仓库。

## 浏览器入口

```ts
import { PaginatedView, PageweftError } from "pageweft"

const view = new PaginatedView(document.querySelector("#preview")!)
const result = await view.render({
  source: html,
  css: `
    @page { size: A5; margin: 20mm 16mm; }
    h1,h2,h3 { break-after: avoid; }
    [data-pageweft-header] { gap: 3mm; }
    [data-pageweft-header] img { width: 8mm; height: 8mm; }
    [data-pageweft-footer] { justify-content: center; gap: 2mm; }
  `,
  pageTemplate: {
    header: '<img src="logo.png" alt=""><span>项目标题</span>',
    footer: '<span data-pageweft-page></span> / <span data-pageweft-pages></span>'
  },
  outline: true,
  resourceMode: "warn",
  minScale: 0.65
}, {
  baseUrl: new URL("./assets/", document.baseURI).href,
  timeoutMs: 600_000
})

// 传给宿主的 IPC：这是普通可序列化数据，不含 iframe、回调或 Node 对象。
const printDocument = result.printDocument
view.destroy() // printDocument 仍然有效
```

渲染失败时捕获 `PageweftError.code`；上一份成功预览继续保留。不要在失败后自动保存上一份结果来代替用户刚请求的版本。

## 候选片段扩展

宿主的缩放、布局关系等规则通过浏览器 `RenderOptions.extensions` 注入，不能写入 SDK 默认表格或 Grid 策略。扩展沿用 `PaginationExtension`（`id`、`apiVersion: 1`），并可提供两个同步钩子：

- `prepareFragment(context)`：候选已挂载、正文区域和脚注已预留后调用。只修改 `context.fragment`；修改尺寸后调用 `context.measure()`，刷新变换占位和脚注预留，返回同一页坐标系中的 `available`、`bounds`。
- `acceptFragment(context)`：完整候选通过内置几何检查后返回 boolean。`false` 使试排回滚，继续尝试拆分或下一页；空页兜底仍被拒绝时抛出 `CONTENT_OVERSIZE`。并排布局内部搜索中间片段不调用此钩子。

两个钩子也参与空页超限兜底；`acceptFragment` 在兜底缩放后执行。目录迭代会重新调用它们。准备钩子可能对同一候选多次执行，必须幂等，不修改 `source`、`container` 或已提交内容，不依赖调用次数；验收钩子只读。钩子抛错终止本次渲染，不会像事件观察器一样忽略失败。异步返回值或错误的返回类型报 `POLICY_FAILED`。

宿主也可通过同步 `createContentFlow({ source, available, createFlow })` 为独立块或并排内容中的对象提供有序分段：返回 `{ length, slice(start, end) }`，索引为半开区间，`slice` 只返回副本；返回 `undefined` 沿用 SDK 默认处理。第一个接管对象的扩展生效，接管的容器不会再被自动展开成子节点任务。独立块先尝试整体放置，再通过现有试排、脚注预留和超限策略放置分段；内部显式分页继续走默认路径。`createFlow(descendant)` 复用文本、图片等现有分段能力；`available` 是当前页正文区域。公开工具 `createTableContentFlow(table, createFlow, splitRow)` 复用表格合并关系、重复表头和标题重建，默认仍按整行分段。哪些行允许拆分、字号和缩放下限由宿主指定；SDK 不识别产品节点或主动改变默认表格策略。

这是同源浏览器内的受信任宿主代码，不是沙箱中的插件。回调不会进入 Stable Snapshot、打印快照或 IPC，Node/Headless 选项不接受它们。没有片段钩子时保持原有分页路径。宿主必须验证自己实现的最终效果，SDK 不内置产品的比例阈值、私有节点或并排起排规则。

## 宿主打印

`printDocument.html` 已完成分页，移除了预览背景、间距、导航及脚本。直接交给宿主打印窗口，**不要再次调用 `renderPdf()` 或 `view.render()`**。`renderPdf()` 仍用于独立 Node/CLI 作业。

Electron 主进程示例（Electron 由宿主提供，不是 Pageweft 的依赖）：

旧工具链若直接消费静态 ESM，可在 SDK 仓库运行以下命令生成自包含的 PDF 完成模块；它复用同一实现，不需要在 Desktop 复制书签或编号算法。普通 npm 接入直接导入 `pageweft/pdf` 即可。

```sh
pnpm exec esbuild src/pdf.ts --bundle --platform=node --format=esm --target=node20 --minify --outfile=dist/pageweft-pdf.esm.js
```

本仓库提供 Lattics Desktop 静态产物的同批交付命令：

```sh
node scripts/desktop-delivery.mjs /path/to/lattics-desktop
```

该命令重新构建 Browser/PDF 产物，校正 sourcemap 文件名并保留许可。为避免同步 SDK 时产生与依赖配置无关的差异，交付命令不向 Desktop 的 `package.json` 写入交付元数据。构建期间源码变化会拒绝交付。

该命令交付后读取目标文件并核对 SHA-256。Desktop 只消费已放入的静态文件，启动与构建不自动生成、复制产物，也不调用 `copy.js`；产物可由开发者手动生成、复制，或显式运行上述命令。手动交付时应同步核对来源与文件指纹。磁盘文件验证不代表运行中的进程已加载新产物。实际 Electron 验收使用独立临时 profile 和当前消费代码；无论宿主版本如何，都必须拒绝尺寸错配。

```ts
import { BrowserWindow } from "electron"
import { completePdf, type PrintDocument } from "pageweft/pdf"

async function printPreview(snapshot: PrintDocument): Promise<Uint8Array> {
  const win = new BrowserWindow({
    show: false,
    webPreferences: { contextIsolation: true, sandbox: true }
  })
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(snapshot.html)}`)
    await win.webContents.executeJavaScript(`(async () => {
      await document.fonts.ready;
      await Promise.allSettled([...document.images].map(image => image.decode()));
    })()`)
    const bytes = await win.webContents.printToPDF({
      preferCSSPageSize: true,
      printBackground: true
    })
    return await completePdf(bytes, snapshot)
  } finally {
    win.destroy()
  }
}
```

如果应用使用自定义资源协议或 session partition，请使用注册了相同协议、相同 partition 的打印窗口。浏览器与打印宿主必须使用相同字体和资源版本；`printDocument` 固定 HTML/CSS 与分页，不会打包外部资源字节。完全离线且需要长期保存时，由宿主提供 data URL 或稳定的本地资源。

`completePdf()` 不启动浏览器，验证实际 PDF 页数和纸张尺寸，再写入精确位置的书签与可选的 `pageLabels`。没有书签时也写入页标签。它不能通过页数判断所有像素是否一致；模板、字体与真实应用版本仍需集成验收。输入错误为 `INPUT_INVALID`，打印尺寸/页数不一致为 `RENDER_FAILED`，`phase` 为 `export`。

任务通知通过 `view.render(input, { onEvent })` 和 `completePdf(bytes, snapshot, metadata, { onEvent })` 接收。事件是可序列化只读数据，宿主可附上自己的任务 ID 后通过 IPC 转发。`progress` 包含当前排版轮次和页码，`issue` 包含问题及处理决定，`completed` / `failed` / `cancelled` 表示该次调用结束。预览完成、宿主打印、后处理和文件保存应依次衔接；只有保存成功才向用户显示导出完成。保存失败时可保留已经生成的 bytes 供再次保存。不要把内核的分页完成或 `completePdf()` 的结束当作文件保存成功。

第三个可选参数接受通用 PDF 元数据 `PdfMetadata`，含 `title`、`author`、`creator`、`producer`。例如 `completePdf(bytes, snapshot, { title: "Research", author: "Author" })` 在同一次解析和保存中写入元数据与书签，宿主无需再次加载 PDF。省略字段保留原值，空字符串清空对应字段。

命名页可在同一文档混排纵向正文与横向附表。IPC 应原样保留 `printDocument.pageSizes`：数组按物理页排序，含每页 `widthMm/heightMm`。`completePdf()` 逐页校验 MediaBox，并按书签目标页的高度转换坐标。旧快照没有该数组时，继续使用顶层 `widthMm/heightMm` 作为统一尺寸。宿主不要另行设置统一 `pageSize` 覆盖 `preferCSSPageSize`。

预览缩放应使用 `report.diagnostics.pageGeometry.pages` 中最大的宽度计算适配比例；顶层 `pageGeometry.width/height` 仅为默认纸张值。页脚模板按每页边距布局。具体 CSS 与语义见 [命名页面](../README.md#命名页面与混合纸张)；本次 SDK 回归不代表宿主的 Electron 打包版本已完成验收。

## 页眉页脚

- `pageTemplate.header` / `footer` 是普通 HTML，位于 `@page` 预留的上下边距内；可放 Logo、文字和页码。
- `[data-pageweft-page]` 显示逻辑页标签，`[data-pageweft-pages]` 显示物理总页数；节的实际总页数使用 `[data-pageweft-section-pages]`。
- 通过 `numbering` 和 `sections` 配置罗马、中文、起始值和前缀，目录、页脚与 PDF 页标签共用结果。分节起点强制另起一页；书签仍用物理页定位。完整契约见 [分节编号](../README.md#封面前置页与正文编号)。
- 省略上述两个选项保留原有物理编号和 `--pageweft-page-number-style` CSS 行为；这种旧用法只改变页脚显示，不适用于需要逻辑页标签的文档。
- 封面使用 `pageTemplate.firstPage: { header: "", footer: "" }` 隐藏装饰；未提供的首页面字段继承普通模板。
- 模板图片或字体加载失败遵循 `resourceMode`：默认 `warn` 记录警告并继续，`error` 报 `RESOURCE_FAILED`；超出预留边距会报 `CONTENT_OVERSIZE`。
- 模板会移除脚本、事件属性和普通 HTML ID，并标记为装饰内容。SVG ID 及其片段/URL 引用会按页隔离；模板样式请使用 class/数据属性，不依赖 ID 选择器。内容高度固定在页边距中，不会自动挤压正文。
- 启用 `pageTemplate` 后使用 DOM 模板打印，不再输出原生 `@page` margin-box 内容，因此不依赖 Chromium 131 的原生页边距能力。
- 这是固定页眉页脚接口，不解释 Paged.js 的 `position: running()` / `content: element()`；接入时把已有页眉 HTML 放进模板即可。

## 目录与书签分别配置

`toc: true` 保留原有行为：生成可见目录、导航和 PDF 书签。`outline: true` 可独立收集 `h1–h6`，不添加目录页；结果在 `report.outline`。`outline: false` 禁止自动 PDF 书签，但保留可见目录。两者分别给出选项时，分别收集各自的标题。

项目元数据可直接映射，不必把层级压成 HTML 标题级别：

```ts
outline: {
  selector: "[data-toc-title]",
  titleAttribute: "data-title",
  levelAttribute: "data-toc-title"
}
```

`toc` 也支持这三个字段。层级必须为正整数，标题属性必须存在，ID 必须唯一；错误给出 `TOC_INVALID_INPUT` 和目标 ID。

## 内容与资源

- Element/DocumentFragment 的 Canvas 转为 PNG 图片；输入自身不变。脚本准备路径使用同一捕获逻辑。污染的 Canvas 明确失败，不能静默变成空白图。
- 文档级 class/style/lang/dir 与普通表单当前值进入快照。Shadow DOM、视频帧和交互组件内部状态仍需宿主转成静态内容。
- `baseUrl` 是绝对资源基址；Node 的 `baseDirectory` 保持原有目录访问限制，两者不可同时指定。`baseUrl` 不会绕过 Node 默认的远程资源禁用。
- CSS 应通过 `css` 或内嵌 `style` 提供。外部 `link rel=stylesheet` 和 `@import` 尚不自动内联，会产生诊断；严格资源模式会阻止导出。
- `resourceMode: "error"` 遇到坏图或加载失败的字体时报错；默认 `warn` 保留旧行为。字体缺字和系统 fallback 不等同于加载失败，仍需要语料验证。
- `oversizeMode: "error"` 禁止缩放与溢出；`minScale` 为 0–1 之间、不含 0 的最小缩放比例，仅在 `scale` 模式下生效。默认不设下限，以兼容现有调用。
- 超高纯文本单元格按字素分片，保留行内结构与重复表头。跨行合并单元格、图片或嵌套表格不强行拆单元格，使用明确的 oversize 策略。
- `break-before/after: avoid/avoid-page` 在可容纳整组时保持相邻块同页；强制分页优先。整组超页时记录 `BREAK_AVOID_RELAXED`，允许正常分页。
- `--pageweft-footnote-continuation` 可覆盖脚注续页提示，例如 `"(continued) "`。

## 宿主专有元素

Lattics 块级公式在宿主 `getHTMLStr` 的 PDF HTML 转换阶段生成普通行片段，再经 `DesktopPaginator` 交给 SDK。公式结构识别、MathML 处理、编号保留和安全切点校验均属于宿主，相关实现与回归测试在 Lattics 仓库维护。Pageweft 仅根据片段尺寸和 `break-inside` 等标准 CSS 完成分页及冻结快照打印，不识别 Lattics / KaTeX 结构，也不依赖 KaTeX。

## 验收入口

`test/desktop-dx.acceptance.ts` 覆盖快照内容、分页约束、长单元格、模板、独立书签、失败保留旧预览，以及销毁预览后打印和 PDF 校验。`pnpm run test:browser` 包含这些检查；现有 Node/CLI、目录 PDF、包消费测试继续运行。

Chrome 自动化通过与真实 Electron 应用验收是不同证据。每个宿主还需用自己的打包版本验证自定义协议、字体、交互组件转换和真实长文档。

宿主已安装 Electron 时，还可执行 `"/path/to/Electron" scripts/electron-smoke.cjs`。脚本使用独立临时 profile，验证 Logo、实际罗马页码和同份快照的 PDF/书签，不启动宿主应用或读取其用户数据。已在 Electron 30.5.1 / Chromium 124.0.6367.243 上验证；该检查不要求 SDK 新增 Electron 依赖。

脚本现包含同尺寸命名页及不同边距。使用 `--mixed-pages` 可检查混合纸张；2026-09-17 在 Electron 30.5.1 / Chromium 124 上复测，该通用脚本仍把第二张 A4 横向打印为 A5，SDK 正确拒绝尺寸错配。同日 Desktop 实际 `DesktopPaginator → printPageweftDocument` 文件打印链路的两页 A5/A4 横向用例通过，不能把这两条链路概括为单一版本结论。Chromium 152 的通用检查已通过；升级或更换打印链路后仍需验证页数、逐页尺寸及宿主实际文档。
