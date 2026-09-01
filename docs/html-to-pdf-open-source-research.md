# HTML → PDF 开源方案调研

> 核验日期：2026-09-01；范围：网页/文档 HTML 到 PDF，不含 Office 原稿转换。结论来自项目官网、官方仓库、包注册表和 W3C 规范；“支持”仍需用本项目样稿验收。
>
> **注意：本文仅是前期研究资料。当前应用没有采用文中任何第三方分页或 HTML→PDF 库，实际实现见 `docs/architecture.md`。**

## 1. 结论先行

HTML → PDF 实际上有四类问题：浏览器页面打印、专业分页排版、浏览器端截图、代码直接绘制 PDF。它们不能只按“能否生成 PDF”横向替换。

- **动态网页、React/Vue、要求与 Chrome 一致**：首选 **Playwright/Puppeteer + 固定版本 Chromium**。两者只是驱动层；相同 Chromium、页面与参数下，PDF 能力没有本质差别。
- **书籍、论文、长文预览、脚注/浮动体/交叉引用**：优先验证 **Vivliostyle**；若 AGPL 不可接受，验证 **Paged.js**，但其稳定版官方支持矩阵仍把脚注和 PDF 书签列为缺失。
- **静态合同、账单、报告，服务端可使用专用模板**：首选 **WeasyPrint**，许可证宽松，分页和 PDF 语义能力强，但不执行 JavaScript。
- **希望直接获得容器化 HTTP 服务**：用 **Gotenberg** 封装 Chromium；它解决部署、API 和后处理，不会增强 Chromium 的 CSS 排版能力。
- **纯前端、短页面、只求“看起来像”**：可用 **html2pdf.js**；其正文是位图，不适合检索、无障碍、归档和长文。
- **Java 栈**：现代 HTML 用 Flying Saucer 的 Chrome 模块，本质仍是 Chromium；受控 XHTML/CSS 2.1 可比较 Flying Saucer Core 与 OpenHTMLtoPDF。
- **新项目排除 wkhtmltopdf**：官方已停止维护，内核长期停留在旧 Qt WebKit。**Prince** 作为商业质量基线，而非开源候选。

## 2. 一页选型表

| 方案 | 类型 / 运行时 | JS | 分页与 PDF 能力 | 部署与适用结论 |
|---|---|---:|---|---|
| Paged.js | JS 浏览器 polyfill；CLI 经 Puppeteer | 是；可写 handler/hook | `@page`、命名页、margin boxes、running string、交叉引用；稳定版官方矩阵未支持脚注/PDF 书签 | 嵌入网页预览或 CLI；MIT 友好，需接受功能和发布通道风险 |
| Vivliostyle | TS/JS Viewer/Core；Node CLI | 页面脚本受限，宜静态/SSR | 本组开源方案中分页 CSS 最广：脚注、page float、running、交叉引用、书签/TOC | 浏览器预览 + CLI；出版优先，先处理 AGPL 合规 |
| Chromium + Playwright/Puppeteer | Blink 原生浏览器；Node 驱动 | 完整 | 现代 Web 最一致；`@page`/margin boxes；高级书籍排版仍缺 `string-set`、`target-counter`、脚注 | 进程池/容器；动态 Web 首选 |
| WeasyPrint | Python ≥3.10 + Pango | 否 | 分页、running、target counters、脚注、链接、书签、PDF/A/UA/X | Python 服务/CLI；静态文档首选 |
| Gotenberg | Go + Docker HTTP API，内置 Chromium/LibreOffice | 同 Chromium | 同 Chromium，另有 outline/tagged、PDF/A/UA 等后处理选项 | 多语言共享服务首选；需网关、资源限额和出站策略 |
| html2pdf.js | 浏览器 JS；html2canvas + jsPDF | 先由浏览器执行 | CSS break 有限；正文栅格化，链接仅可叠加 | 无服务端；短页视觉导出，不作正式文档底座 |
| wkhtmltopdf | C++ CLI + Qt WebKit | 老旧 JS 引擎 | 有 TOC/outline/链接/页眉页脚，但现代 CSS/JS 不可靠 | 只维持遗留兼容，隔离不可信输入 |

## 3. 能力矩阵

符号：✅ 官方明确支持；◐ 有条件/由下游引擎提供/需验收；❌ 明确缺失；“程序化”表示不是 HTML/CSS 布局能力。

| 方案 | CSS/分页 | 字体 | 链接 | TOC/书签 | 页眉页脚/页码 | 脚注 | PDF 语义 |
|---|---|---|---|---|---|---|---|
| Paged.js | ✅ 广；有[支持矩阵](https://pagedjs.org/en/documentation/14-supported-feature-of-the-w3c-specifications/) | ◐ 浏览器 | ◐ 打印链路 | ✅ 交叉引用 / ❌ PDF 书签 | ✅ | ❌ | ◐ Chromium 输出 |
| Vivliostyle | ✅ [广泛 CSS](https://docs.vivliostyle.org/en/reference/supported-css-features/) | ✅ `@font-face` | ✅ | ✅ [TOC→书签](https://docs.vivliostyle.org/en/cli/toc-page/) | ✅ | ✅ | ◐ PDF/X 等需按 CLI 设置验收 |
| Chromium | ✅ 现代 Web；高级分页有限 | ✅；生成前等待字体 | ◐ 内外链需回归 | ◐ outline 选项；无自动 TOC | ✅ | ❌ | ◐ tagged/outline 仍有实验性接口 |
| WeasyPrint | ✅ [CSS/GCPM](https://doc.courtbouillon.org/weasyprint/latest/api_reference.html) | ✅ 嵌入/子集化 | ✅ | ✅ | ✅ | ✅ | ◐ 可生成 PDF/A、UA、X；合规仍须验证 |
| Gotenberg | 同 Chromium | 同 Chromium/容器字体 | ◐ | ◐ outline | ✅ 独立 header/footer HTML | ❌ | ◐ 可请求 tagged、PDF/A、UA 后处理，仍须验证 |
| html2pdf.js | ◐ `break-*`/legacy break | ◐ 栅格化 | ◐ `enableLinks` 叠加 | ❌ | ◐ 手工 | ❌ | ❌ 正文不可搜索/选择 |
| wkhtmltopdf | ◐ 老 WebKit | ✅ 系统字体 | ✅ | ✅ | ✅ | ❌/有限 | ◐ |
| OpenHTMLtoPDF | ◐ XHTML + CSS 2.1/扩展 | ◐ fallback；无 OpenType | ✅ | ✅ | ✅ | ✅ | ◐ 可生成 PDF/A、PDF/UA；仍须验证 |
| Flying Saucer Core | ◐ XHTML + CSS 2.1 | ✅ | ✅ | ✅ | ✅ | ◐ | ◐ OpenPDF；Chrome 模块另计 |
| Dompdf / mPDF | ◐ PHP 专用 HTML/CSS 子集 | ◐ | ✅ | ◐ | ✅ | ◐ | ◐ 需专用模板与验证 |
| Prince（商业） | ✅ 专业分页基线 | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ 多种合规/可访问 PDF |

## 4. 逐项核验

### 4.1 Paged.js

- [官方仓库](https://github.com/pagedjs/pagedjs)说明其在浏览器中 polyfill Paged Media/GCPM，并以 `BreakToken` 逐页克隆和分片 DOM；[入门文档](https://pagedjs.org/en/documentation/2-getting-started-with-paged.js/)覆盖 polyfill、npm 和 CLI，[hooks](https://pagedjs.org/en/documentation/10-handlers-hooks-and-custom-javascript/)允许自定义排版。
- [页面规则](https://pagedjs.org/en/documentation/5-web-design-for-print/)、[margin boxes/running strings](https://pagedjs.org/en/documentation/7-generated-content-in-margin-boxes/)和[交叉引用](https://pagedjs.org/en/documentation/-cross-references/)适合网页内分页预览；PDF 仍依赖浏览器打印或 Puppeteer CLI。长文全量分页会产生大量页面 DOM，性能不能从功能表推断。
- [MIT](https://github.com/pagedjs/pagedjs/blob/main/LICENSE.md)。npm 稳定版仍为 [0.4.3（2023-07-06）](https://www.npmjs.com/package/pagedjs)，而 [main 的 package.json 已是 0.5.0-beta.2](https://github.com/pagedjs/pagedjs/blob/main/package.json)，官方仓库截至 2026-04-23 仍有推送：属于“代码有维护、稳定发布明显滞后”。

### 4.2 Vivliostyle

- [Viewer](https://docs.vivliostyle.org/en/viewer/vivliostyle-viewer/)提供浏览器分页预览；`renderAllPages=false` 只做快速渲染和粗略页数，不等于完整虚拟化；打印/准确页数需全量渲染。[CLI](https://docs.vivliostyle.org/en/cli/getting-started/)用于 PDF/EPUB 输出。
- 官方 CSS 表覆盖命名页、margin boxes、running、交叉引用、[脚注](https://docs.vivliostyle.org/en/cookbook/footnotes/)、page floats、writing modes、Ruby、字体等；[前端框架限制](https://docs.vivliostyle.org/en/cli/frontend-framework-support/)明确 SPA/client-side routing 不受支持，客户端 JS 也可能不能正确工作，应提供静态/SSR 输入。
- [AGPL-3.0](https://vivliostyle.org/faq/#vivliostyle-license-faq)，Core 另含 Apache-2.0 衍生代码，分发/网络服务边界须法律复核。当前 [Vivliostyle.js 2.45.0](https://github.com/vivliostyle/vivliostyle.js/releases/tag/v2.45.0)、[@vivliostyle/cli 11.2.0](https://www.npmjs.com/package/@vivliostyle/cli)，仓库 [2026-09-01 仍有提交](https://github.com/vivliostyle/vivliostyle.js/commit/37c81fdcd7339dbb1b34423357b220aac1013a36)。

### 4.3 Playwright / Puppeteer + Chromium

- Chromium 的 [`Page.printToPDF`](https://chromedevtools.github.io/devtools-protocol/tot/Page/#method-printToPDF)支持纸张、边距、页范围、header/footer template、CSS 页尺寸、stream，以及实验性的 tagged PDF/document outline。Playwright [`page.pdf`](https://playwright.dev/docs/api/class-page#page-pdf)和 Puppeteer [`page.pdf`](https://pptr.dev/api/puppeteer.page.pdf)是其上层封装；Puppeteer 明确生成前等待字体。
- Chrome 131 起原生支持 [16 个 `@page` margin boxes 与 `page/pages` counters](https://developer.chrome.com/blog/print-margins)，但同一官方文章仍把 `string-set/string()`、`target-counter()`、脚注列为未来能力。header/footer template 中脚本不执行，也不能继承页面样式。
- 适合先执行完整页面 JS，再等待 font/network/app-ready 信号生成矢量、可搜索 PDF。固定 Chrome 版本、字体和 locale；复用 browser、隔离 context；验证内部锚点、outline/tagged、背景色和分页。
- Playwright/Puppeteer 均为 [Apache-2.0](https://github.com/microsoft/playwright/blob/main/LICENSE)，Chromium 顶层为 [BSD-3-Clause 且含多种第三方许可证](https://github.com/chromium/chromium/blob/main/LICENSE)。当前 [Playwright 1.62.1](https://github.com/microsoft/playwright/releases/tag/v1.62.1)、[Puppeteer 25.9.0](https://github.com/puppeteer/puppeteer/releases/tag/puppeteer-v25.9.0)，[Chrome 152 稳定版于 2026-08-25 发布](https://chromereleases.googleblog.com/2026/08/stable-channel-update-for-desktop_0256176589.html)，均处于活跃维护。

### 4.4 WeasyPrint

- [官方说明/API](https://doc.courtbouillon.org/weasyprint/latest/api_reference.html)：自研 Python 排版引擎而非浏览器，支持 GCPM 的 running elements、target counters、脚注，以及链接、书签/outline、附件、表单、字体嵌入/子集化和 PDF/A、PDF/UA、PDF/X；不执行 JavaScript。
- Python ≥3.10，依赖 Pango 等系统库（[安装文档](https://github.com/Kozea/WeasyPrint/blob/main/docs/first_steps.rst)）。[官方性能提示](https://doc.courtbouillon.org/weasyprint/latest/common_use_cases.html)指出大 CSS/DOM、跨页表格可能很慢；不可信 HTML 要限制 URL fetch、时间和内存。
- [BSD-3-Clause](https://github.com/Kozea/WeasyPrint/blob/main/LICENSE)；[69.0 于 2026-06-02 发布](https://github.com/Kozea/WeasyPrint/releases/tag/v69.0)，[2026-08-31 仍有提交](https://github.com/Kozea/WeasyPrint/commit/9da93912a135208affe415069016f76e95209691)。

### 4.5 Gotenberg

- [官方仓库](https://github.com/gotenberg/gotenberg)定位为 Docker HTTP API；[Chromium HTML route](https://gotenberg.dev/docs/convert-with-chromium/convert-html-to-pdf)接收 HTML/资产/字体，支持等待 delay/expression/selector、header/footer、outline/tagged、PDF/A/UA、页范围和后处理。
- 它不是新渲染器：网页能力与缺陷仍来自容器内 Chromium。价值在跨语言 API、统一镜像、并发/超时和 LibreOffice/PDF 工具链；镜像含多种依赖和字体，不能只按 Gotenberg 的 MIT 判断整体许可证清单。
- [MIT](https://github.com/gotenberg/gotenberg/blob/main/LICENSE)；[8.36.0 于 2026-08-14 发布](https://github.com/gotenberg/gotenberg/releases/tag/v8.36.0)，[2026-08-31 仍有提交](https://github.com/gotenberg/gotenberg/commit/c2a85f92d08b687a2d7ce150b1aeaed6d2a7a42a)。

### 4.6 html2pdf.js

- [README](https://github.com/eKoopmans/html2pdf.js#readme)明确它是浏览器端 html2canvas → jsPDF 链路，不能在 Node.js 运行；有 CSS/legacy page-break 规则及 `enableLinks`。
- 官方 Known issues 明确：正文被绘制为图片，文本不可选择/搜索、文件大；DOM clone/reflow 有差异；浏览器 canvas 尺寸上限可使长文空白。因此只适合短页面视觉快照。
- [MIT](https://github.com/eKoopmans/html2pdf.js/blob/main/LICENSE)；[0.14.0 于 2026-01-12 发布](https://github.com/eKoopmans/html2pdf.js/releases/tag/v0.14.0)，[2026-07-22 仍有提交](https://github.com/eKoopmans/html2pdf.js/commit/6ebca2f761b8fa9cd7f8591bfbf0ccea925cb1f7)。

### 4.7 wkhtmltopdf

- [使用手册](https://wkhtmltopdf.org/usage/wkhtmltopdf.txt)有 JS delay、链接、outline/TOC、header/footer 和 headless CLI；但[官方状态页](https://wkhtmltopdf.org/status.html)说明 Qt 4 自 2015 年失去支持、其 WebKit 自 2012 年未更新，并警告不要处理不可信 HTML，动态 JS 建议转 Puppeteer。
- [LGPL-3.0](https://github.com/wkhtmltopdf/wkhtmltopdf/blob/master/LICENSE)；最后版本 [0.12.6（2020-06-10）](https://github.com/wkhtmltopdf/wkhtmltopdf/releases/tag/0.12.6)，[仓库已归档](https://github.com/wkhtmltopdf/wkhtmltopdf)，组织于 2024-07-10 明示不再维护。

### 4.8 Java 与代码绘制补充

- **OpenHTMLtoPDF**：[社区新仓库](https://github.com/openhtmltopdf/openhtmltopdf)为 Java 8+、LGPL-2.1-or-later；不执行 JS，不支持 flex/grid/透明度，强调受控 XHTML/CSS 2.1，支持 PDF/A/UA、SVG/MathML、fallback font、有限 RTL、脚注。Maven Central 当前 [`io.github.openhtmltopdf` 1.1.84](https://repo1.maven.org/maven2/io/github/openhtmltopdf/openhtmltopdf-pdfbox/maven-metadata.xml)，更新于 2026-08-31；旧 `danfickle` 仓库不是当前活跃来源。
- **Flying Saucer**：[官方仓库](https://github.com/flyingsaucerproject/flyingsaucer)为 Java 21+、LGPL-2.1-or-later；Core 是 XHTML/CSS 2.1 + OpenPDF，不执行 JS，支持字体、链接、书签、margin boxes/页码；另有 `flying-saucer-chrome-pdf` 委托 Chrome，现代 HTML 能力应归于 Chromium。当前 [10.5.0](https://github.com/flyingsaucerproject/flyingsaucer/releases/tag/v10.5.0)。
- **jsPDF**：[MIT](https://github.com/parallax/jsPDF/blob/master/LICENSE) 的浏览器/Node JS PDF API；`html()` 仍依赖 html2canvas（[README](https://github.com/parallax/jsPDF#optional-dependencies)），故不是独立的 HTML 排版引擎。当前 [4.2.1](https://github.com/parallax/jsPDF/releases/tag/v4.2.1)。
- **PDFKit**：[MIT](https://github.com/foliojs/pdfkit/blob/master/LICENSE) 的 Node/browser 程序化 PDF 绘图库，支持矢量、字体子集、链接、outline、tagged PDF/PDF-UA 和表格（[README](https://github.com/foliojs/pdfkit)），但没有 HTML/CSS parser。适合固定模板直接绘制；当前 [0.20.2](https://github.com/foliojs/pdfkit/releases/tag/v0.20.2)。
- **Dompdf / mPDF（PHP）**：Dompdf 是 [LGPL-2.1](https://github.com/dompdf/dompdf/blob/master/composer.json) 的 CSS 2.1 渲染器，但[官方列出](https://github.com/dompdf/dompdf#limitations-known-issues)不支持 flex/grid、表格单元格不能跨页；mPDF 为 [GPL-2.0](https://github.com/mpdf/mpdf/blob/development/composer.json)，其[官方 README](https://github.com/mpdf/mpdf#about-css-support-and-development-state)明确建议现代 CSS/复现现有网页改用 headless Chrome。两者仅在 PHP-only、可维护专用模板时进入候选。
- **Prince（商业参照）**：[专有商业许可](https://www.princexml.com/purchase/license_faq/)，非商业免费版带标识；[分页文档](https://www.princexml.com/doc/paged/)覆盖脚注、page floats、running headers、交叉引用、书签、字体和合规 PDF。脚本是受控排版脚本而非现代浏览器兼容层。当前 [Prince 16.2](https://www.princexml.com/forum/topic/5208/prince-16.2)，可作为高质量输出和支持成本的对照组。

## 5. 场景决策树

1. 输入依赖浏览器 JS 或必须复现线上页面？**是 → Chromium**；只需 HTTP 容器服务 → **Gotenberg**，需代码内精细控制 → **Playwright/Puppeteer**。
2. 否；是否需要脚注、page floats、running chapter title、交叉引用、出版级预览？**是 → Vivliostyle**；AGPL 不可接受 → 先评估 **WeasyPrint** 能否改为静态模板，再以 **Paged.js** 作 MIT 对照。
3. 否；是否为静态服务端文档且重视书签、PDF/A/UA、字体嵌入？**是 → WeasyPrint**。
4. 是否必须 Java 内嵌？现代网页 → **Flying Saucer Chrome 模块**；受控 XHTML → 比较 **OpenHTMLtoPDF / Flying Saucer Core**。必须 PHP 内嵌且可维护专用模板，才比较 **Dompdf / mPDF**。
5. 是否只能浏览器端且接受位图正文？**是 → html2pdf.js**；否则不要用截图链路。
6. 是否需要商业 SLA 或开源方案无法通过出版样稿？将 **Prince** 纳入成本对比；不要为新项目选择 wkhtmltopdf。

## 6. PoC 验证矩阵

用同一套真实样稿对短文、100/500 页长文、复杂表格、CJK/emoji/RTL、脚注/交叉引用、动态 SPA 各跑 10 次；记录冷启动、热启动、P50/P95、峰值 RSS、PDF 大小与失败率，不能以项目活跃度推断性能。

| 验收轴 | 必测样例与通过条件 |
|---|---|
| 视觉与分页 | 基准截图逐页 diff；孤行寡行、表头重复、图片/表格跨页、空白页、奇偶页和 bleed/marks 符合预期 |
| 字体 | 离线固定字体；CJK/emoji/连字/粗斜体不 fallback；PDF 检查字体嵌入、子集化和可复制文本 |
| 导航 | 外链、内部锚点、自动 TOC、页码、outline/bookmarks 均由 PDF 阅读器实测，不只看 DOM |
| 语义/合规 | 文本可搜可选；按需求用 veraPDF/PAC 或同类工具验 PDF/A、PDF/UA、tagged 结构；不要把“生成成功”等同合规 |
| JS/资源就绪 | 延迟请求、懒加载、webfont、图表、认证页面；以业务 ready signal + font ready 为准，验证超时/失败关闭 |
| 稳定性 | 并发、超长输入、恶意 CSS/图片、断网、资源 404；验证超时、内存/CPU/页数/下载大小上限和进程回收 |
| 可复现性 | 锁定镜像 digest、浏览器/库/字体/locale/timezone；同输入多次输出页数与关键对象稳定 |
| 运维成本 | 镜像体积、冷启动、进程池、队列/背压、观测指标、崩溃恢复、升级回归样本和 CVE 响应 |

建议首轮只对 **Chromium（Playwright）/ Vivliostyle / WeasyPrint** 做三路 PoC，必要时加入 Gotenberg（验证运维形态，不重复评测排版引擎）和 Prince（商业基线）。

## 7. 共同风险与仍待确认

- [CSS Paged Media Level 3](https://www.w3.org/TR/css-page-3/)、[CSS Fragmentation Level 3](https://www.w3.org/TR/css-break-3/)与[Generated Content for Paged Media](https://www.w3.org/TR/css-gcpm-3/)仍存在草案/实现差异；同名 CSS 不代表跨引擎同结果。
- AGPL（Vivliostyle）、LGPL（Java 方案）及 Gotenberg/Chromium 镜像第三方依赖需结合实际分发、SaaS、修改方式由法务确认；本报告不是法律意见。
- Chromium 的内部链接、outline/tagged PDF、CSS margin boxes 与无障碍结果会随版本变化；必须锁版本并逐次升级回归。
- 尚未用本项目 HTML/字体实测，因此 CJK fallback、复杂表格/脚注、长文内存、准确页数和吞吐均是未决项。
- 若预览与导出使用不同引擎，分页必然可能漂移；应尽量共用排版引擎、版本、字体和 CSS，并把差异阈值写入验收标准。
