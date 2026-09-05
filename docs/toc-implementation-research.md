# 开源库目录实现核查

> 核验日期：2026-09-04。范围：正文目录、页码回填、预览导航、PDF 书签。只检查官方源码、文档与测试；未安装、构建或运行上游引擎，未生成 PDF 验收产物。

## 1. 结论

目录需要拆成三个可独立验收的输出：参与分页的正文目录、预览导航树、PDF outline。它们可以共享标题树和目标身份，但页码与 PDF 目的地必须来自最终布局。

| 对照 | 目录来源 | 页码回填与重排 | PDF outline |
|---|---|---|---|
| Paged.js + CLI | 官方教程由调用方在 `beforeParsed` 构造目录 | `target-counter()` 在逐页布局后写 CSS counter；有 overflow 续排，未见明确的目录依赖收敛协议 | 官方 CLI 单独收集 heading，以 pdf-lib 写 Outlines |
| Vivliostyle Core + CLI | CLI 从文档列表/标题生成；Core 读取现成 TOC 导航结构 | 记录目标与引用源页；重排受影响页，最新 Core 有带上限的跨文档稳定化循环 | CLI 读取 Core TOC 树，以命名目的地写 PDF Outlines |
| WeasyPrint | 正文目录由输入 HTML/CSS 提供；标题默认另生成书签 | 缓存目标页 counter，失效依赖源页，最多布局 8 轮 | 从布局 box 直接取得书签及坐标，写 PDF |

表中结论的实现证据见下文。对 Pageweft 的建议是先建立稳定目标映射和有界页码重排，再共用目录树输出预览导航与书签；不必为首版移植整套增量分页机制。

## 2. 固定版本与证据边界

| 仓库 | 本次固定 commit |
|---|---|
| Paged.js | `6b0ff8089f472a17247e44671da93d2d931e656e` |
| Paged.js CLI | `1fc8c8956d665347a6a105c927be405a3ac462d6` |
| Vivliostyle.js | `014bc0006f0d47a656d1593b1e432d3d9d266deb` |
| Vivliostyle CLI | `37f0eaff47bfdecda6683de1d64f6c4abc0e7464` |
| VFM 2.7.2 | `ae9e5564dcd72dfa4a146df317f8bcfe68d7f851` |
| WeasyPrint | `9da93912a135208affe415069016f76e95209691` |
| Pageweft | `a987f8237b99f34ec6f1e5fb022ea243be8ea955` |

Vivliostyle CLI 固定依赖 `@vivliostyle/viewer: 2.45.0`、`@vivliostyle/vfm: 2.7.2`；本次另查 Core 仓库 HEAD，**不能将 Core HEAD 的修复直接写成该 CLI 发布包已具备的行为**。[CLI 依赖](https://github.com/vivliostyle/vivliostyle-cli/blob/37f0eaff47bfdecda6683de1d64f6c4abc0e7464/package.json#L40-L47)

## 3. Paged.js：调用方生成目录，内核解析目标 counter

### 3.1 目录树、ID 与样式

官方教程提供 `createToc()`，在 `beforeParsed` 运行；selector 数组顺序映射层级，缺 ID 时赋 `title-element-N`，生成平铺 `ul/li` 后以层级 class 控制缩进。这是应用脚本约定，不能视为内核自动扫描所有标题的目录 API。示例引导线采用重复点号及 CSS 布局。[官方目录教程](https://pagedjs.org/posts/en/build-a-table-of-contents-from-your-html/)

### 3.2 页码回填和重排边界

CSS 解析把 `target-counter()` 改成带唯一名称的 `counter()`；`afterPageLayout()` 扫描尚未处理的引用，定位目标所在页，从前页累计 page counter 的 reset/increment，再写回 CSS counter 值并标记已处理。[target-counters.js](https://github.com/pagedjs/pagedjs/blob/6b0ff8089f472a17247e44671da93d2d931e656e/src/modules/generated-content/target-counters.js#L50-L219)

它并非完全没有重排：页内 `ResizeObserver` 检测 overflow，chunker 可取消当前流程并从断点继续；但 `rendered` 后的 overflow 会被忽略，underflow 处理为空。`flow()` 的取消重试也没有表达“目标变页 → 所有引用失效 → 校验目录稳定”的依赖协议，不能据此承诺目录扩大或缩小后的页码必然收敛。[页观察器](https://github.com/pagedjs/pagedjs/blob/6b0ff8089f472a17247e44671da93d2d931e656e/src/chunker/page.js#L307-L350)、[overflow/underflow](https://github.com/pagedjs/pagedjs/blob/6b0ff8089f472a17247e44671da93d2d931e656e/src/chunker/chunker.js#L674-L709)、[取消重试](https://github.com/pagedjs/pagedjs/blob/6b0ff8089f472a17247e44671da93d2d931e656e/src/chunker/chunker.js#L291-L295)

已有目标页码测试检查生成内容和首张 PDF 快照；该测试不足以证明 9→10、99→100、目录跨页或回填后缩页等情况。[target-counter.spec.js](https://github.com/pagedjs/pagedjs/blob/6b0ff8089f472a17247e44671da93d2d931e656e/specs/target/target-counter/target-counter.spec.js#L17-L32)

### 3.3 官方 CLI 已有独立 PDF 书签实现

Paged.js CLI 默认 `outlineTags = h1,h2,h3`，支持自定义 tags。它在打印前收集匹配 heading，按 tags 顺序建立层级、编码 ID 并插入隐藏链接注册目的地；打印后以 pdf-lib 写 Outlines 和命名 `Dest`。代码还可检查 PDF `Dests` 并警告缺失目标。这里的目标坐标同样来自 Chromium，而不是 CLI 手动计算。[默认 tags](https://github.com/pagedjs/pagedjs-cli/blob/1fc8c8956d665347a6a105c927be405a3ac462d6/src/cli.js#L161)、[收集与注册目的地](https://github.com/pagedjs/pagedjs-cli/blob/1fc8c8956d665347a6a105c927be405a3ac462d6/src/outline.js#L15-L77)、[PDF 树与诊断](https://github.com/pagedjs/pagedjs-cli/blob/1fc8c8956d665347a6a105c927be405a3ac462d6/src/outline.js#L97-L161)、[打印后处理链路](https://github.com/pagedjs/pagedjs-cli/blob/1fc8c8956d665347a6a105c927be405a3ac462d6/src/printer.js#L316-L349)

因此，旧选型文档中 Paged.js 的“PDF 书签 ❌”不能作为整个生态的结论；官方 CLI 存在上述后处理实现。本次仅记录这一纠正，未改旧文档。另需区分版本：该 CLI 依赖 `pagedjs: ^0.4.3`，不能假定实际安装版本就是本次审查的 Core HEAD。[原矩阵](https://github.com/dxc111/html2pdf/blob/a987f8237b99f34ec6f1e5fb022ea243be8ea955/docs/html-to-pdf-open-source-research.md#L35-L38)、[CLI 依赖](https://github.com/pagedjs/pagedjs-cli/blob/1fc8c8956d665347a6a105c927be405a3ac462d6/package.json#L28-L37)

## 4. Vivliostyle：生成、引用解析、导航和 PDF 后处理分层

### 4.1 CLI 的目录来源与标题身份

`getStructuredSectionFromHtml()` 收集 `h1`–`h6`，排除 blockquote 内标题，按文档顺序及标题级别递归建树；目录深度以实际 heading level 筛选。标题文本另保存清洗后的 HTML 和规范化纯文本；文档项只有一个顶层 H1 时，默认转换省略重复文档标题。[收集及层级](https://github.com/vivliostyle/vivliostyle-cli/blob/37f0eaff47bfdecda6683de1d64f6c4abc0e7464/src/processor/html.tsx#L231-L277)、[目录转换](https://github.com/vivliostyle/vivliostyle-cli/blob/37f0eaff47bfdecda6683de1d64f6c4abc0e7464/src/processor/html.tsx#L311-L459)

**HTML 收集器不补 ID**：只用 `head.id || parent.id`；没有目标 ID 的目录项输出 `<span>`，有 ID 才输出链接。Markdown 默认走 VFM；VFM 2.7.2 的 slug 插件为每棵 Markdown AST 建 GithubSlugger，按已有 ID 或标题文本生成 ID，再写入 heading 属性。这两种输入不能混称“自动补齐所有标题 ID”。[HTML 链接条件](https://github.com/vivliostyle/vivliostyle-cli/blob/37f0eaff47bfdecda6683de1d64f6c4abc0e7464/src/processor/html.tsx#L349-L363)、[默认处理器](https://github.com/vivliostyle/vivliostyle-cli/blob/37f0eaff47bfdecda6683de1d64f6c4abc0e7464/src/config/resolve.ts#L1118-L1128)、[VFM slug](https://github.com/vivliostyle/vfm/blob/ae9e5564dcd72dfa4a146df317f8bcfe68d7f851/packages/vfm/src/plugins/slug.ts#L21-L60)

生成器支持文档列表/章节列表转换函数；默认模板有 `<nav role="doc-toc">`。`processTocHtml()` 仅向选中的空 nav 注入生成内容，已有内容的作者目录保留。[模板与内容注入](https://github.com/vivliostyle/vivliostyle-cli/blob/37f0eaff47bfdecda6683de1d64f6c4abc0e7464/src/processor/html.tsx#L375-L518)

### 4.2 Core 的页码依赖与有界稳定化

1. 目标未布局时，`target-counter()` 返回 `??`，并登记当前引用源页；已布局目标读取其 counter 快照，不能直接把物理页索引当显示页码。[引用求值](https://github.com/vivliostyle/vivliostyle.js/blob/014bc0006f0d47a656d1593b1e432d3d9d266deb/packages/core/src/vivliostyle/counters.ts#L408-L468)
2. 每页完成时收集该页 ID、页 counter、文档 counter、引用及页索引；目标页就绪后，解析器取依赖它的源页，恢复源页 counter/布局状态并重排。[finishPage](https://github.com/vivliostyle/vivliostyle.js/blob/014bc0006f0d47a656d1593b1e432d3d9d266deb/packages/core/src/vivliostyle/counters.ts#L1324-L1399)、[依赖源页重排](https://github.com/vivliostyle/vivliostyle.js/blob/014bc0006f0d47a656d1593b1e432d3d9d266deb/packages/core/src/vivliostyle/epub.ts#L2187-L2302)
3. counter 解析嵌套作用域内延后处理连锁引用；最外层退出后排空队列，同轮处理过的页不再自入队。这针对源码注明的无限重排问题，不能简化成固定两遍。[延后队列与防重入](https://github.com/vivliostyle/vivliostyle.js/blob/014bc0006f0d47a656d1593b1e432d3d9d266deb/packages/core/src/vivliostyle/epub.ts#L2496-L2603)
4. 最新 Core 的跨文档后缀重排上限为 `max(3, spineCount * 2 + 2)`；每轮更新保留目标 counter，变化目标重新触发引用源页布局，必要时再次失效后续文档。超过上限抛 `Cross-reference pagination did not stabilize`。代码明确解释：仅 patch 文字不足以处理宽度变化。[有界循环](https://github.com/vivliostyle/vivliostyle.js/blob/014bc0006f0d47a656d1593b1e432d3d9d266deb/packages/core/src/vivliostyle/epub.ts#L2842-L2902)

这里可借鉴的是目标依赖、状态失效和终止协议；上限用于特定跨文档后缀路径，不应概括为所有布局问题都保证在该次数内结束。页码格式、引导线等另由 CSS 生成内容承担，官方夹具直接使用 `leader(dotted) target-counter(attr(href), page)`。[目录样式夹具](https://github.com/vivliostyle/vivliostyle.js/blob/014bc0006f0d47a656d1593b1e432d3d9d266deb/packages/core/test/files/leader/toc-leader.html#L1-L30)

### 4.3 预览目录与 PDF 目的地

Core 读取 EPUB nav、`role="doc-toc"`，或符合后备选择器且包含列表链接的目录元素。TOC 侧栏复用目录文档但使用独立样式，输出可展开的 ARIA tree；`getTOC()` 从侧栏树导出 `{id, title, children}`，不是再次扫描正文 heading。[目录发现](https://github.com/vivliostyle/vivliostyle.js/blob/014bc0006f0d47a656d1593b1e432d3d9d266deb/packages/core/src/vivliostyle/toc.ts#L42-L95)、[侧栏与树导出](https://github.com/vivliostyle/vivliostyle.js/blob/014bc0006f0d47a656d1593b1e432d3d9d266deb/packages/core/src/vivliostyle/toc.ts#L254-L352)

Core 将文档 URL + fragment 编码成跨文档目标身份，并仅在首个 fragment 放置带转换后 ID 的绝对定位 `<a>`。CLI 先显示/隐藏侧栏，让 Chromium 在 DOM 中看到 TOC 链接，再调用 `page.pdf()`；后处理以 pdf-lib 写 `Title/Parent/Prev/Next/First/Last/Count` 和 `Dest = item.id`。**目标坐标依赖 Chromium 生成的命名目的地；CLI 此处没有自己测量标题坐标或构造 XYZ 数组。**[ID 转换](https://github.com/vivliostyle/vivliostyle.js/blob/014bc0006f0d47a656d1593b1e432d3d9d266deb/packages/core/src/vivliostyle/epub.ts#L938-L964)、[输出锚点](https://github.com/vivliostyle/vivliostyle.js/blob/014bc0006f0d47a656d1593b1e432d3d9d266deb/packages/core/src/vivliostyle/vgen.ts#L2044-L2066)、[TOC 与打印](https://github.com/vivliostyle/vivliostyle-cli/blob/37f0eaff47bfdecda6683de1d64f6c4abc0e7464/src/output/pdf.ts#L350-L370)、[PDF Outlines](https://github.com/vivliostyle/vivliostyle-cli/blob/37f0eaff47bfdecda6683de1d64f6c4abc0e7464/src/output/pdf-postprocess.ts#L269-L327)

### 4.4 测试能证明什么

CLI 测试明确断言缺 ID 输出 span、标题级别/嵌套、编码 fragment 和深度筛选；Core 单元测试覆盖目标前移时引用失效、保留引用变化导致后缀再重排、延后队列不反复处理同页。[CLI TOC 测试](https://github.com/vivliostyle/vivliostyle-cli/blob/37f0eaff47bfdecda6683de1d64f6c4abc0e7464/tests/toc.test.ts#L290-L455)、[目标前移](https://github.com/vivliostyle/vivliostyle.js/blob/014bc0006f0d47a656d1593b1e432d3d9d266deb/packages/core/test/spec/vivliostyle/counters-spec.js#L169-L199)、[重复重排](https://github.com/vivliostyle/vivliostyle.js/blob/014bc0006f0d47a656d1593b1e432d3d9d266deb/packages/core/test/spec/vivliostyle/epub-spec.js#L1265-L1321)、[队列测试](https://github.com/vivliostyle/vivliostyle.js/blob/014bc0006f0d47a656d1593b1e432d3d9d266deb/packages/core/test/spec/vivliostyle/epub-spec.js#L1657-L1790)

这些是本次读到的测试覆盖，不代表本机执行通过，也不替代真实 PDF 书签目标验证。

## 5. WeasyPrint：目标 counter 驱动脏页重排，书签直接来自布局

`TargetCollector` 登记 anchor，重复 ID 发 warning，引用不存在的 anchor 发 error；pending 引用在目标可用后重新解析。`cache_target_page_counters()` 比较目标计数快照，变化时更新依赖内容并将引用源页标为 `content_changed`。[目标收集、解析及失效](https://github.com/Kozea/WeasyPrint/blob/9da93912a135208affe415069016f76e95209691/weasyprint/css/targets.py#L91-L230)

分页仅把 anchor 的首次出现记为目标位置，避免跨页 continuation 反复覆盖；后续布局复用未失效页，只重排 dirty 或依赖总页数的页。[首次 anchor](https://github.com/Kozea/WeasyPrint/blob/9da93912a135208affe415069016f76e95209691/weasyprint/layout/page.py#L718-L735)、[按需重排](https://github.com/Kozea/WeasyPrint/blob/9da93912a135208affe415069016f76e95209691/weasyprint/layout/page.py#L986-L1013)

`layout_document(max_loops=8)` 依据 `content_changed` 和依赖总页数的变化决定是否继续，稳定则 break；达到 8 轮后的这条路径没有专门的不收敛错误分支。因此应描述为“有轮数上限”，不能描述为“保证收敛，失败必报错”。[布局循环](https://github.com/Kozea/WeasyPrint/blob/9da93912a135208affe415069016f76e95209691/weasyprint/layout/__init__.py#L103-L149)

正文目录的链接和 `target-counter()` 来自输入 HTML/CSS；PDF 书签另走布局元数据：默认 UA CSS 给 `h1`–`h6` 设置 bookmark level，布局收集书签位置，`make_bookmark_tree()` 将 `(page, x, y)` 转为 PDF 坐标，再写入 outlines。它无需正文中先存在一份目录。[默认书签级别](https://github.com/Kozea/WeasyPrint/blob/9da93912a135208affe415069016f76e95209691/weasyprint/css/html5_ua.css#L145-L151)、[坐标转换](https://github.com/Kozea/WeasyPrint/blob/9da93912a135208affe415069016f76e95209691/weasyprint/document.py#L270-L301)、[写 outlines](https://github.com/Kozea/WeasyPrint/blob/9da93912a135208affe415069016f76e95209691/weasyprint/pdf/__init__.py#L245-L246)

官方测试涵盖前后向 target counter/text、自定义 counter、float/absolute 目标、页组 counter reset 和 bookmark tree 预期结构；本次只审查测试，未执行。[target 测试](https://github.com/Kozea/WeasyPrint/blob/9da93912a135208affe415069016f76e95209691/tests/css/test_target.py)、[页组 counter](https://github.com/Kozea/WeasyPrint/blob/9da93912a135208affe415069016f76e95209691/tests/layout/test_page.py#L1039-L1068)、[API 与书签测试](https://github.com/Kozea/WeasyPrint/blob/9da93912a135208affe415069016f76e95209691/tests/test_api.py)

## 6. Pageweft 的接入点与需求补齐

现有需求已包含页码计数器、交叉引用与收敛重排、链接/书签及预览侧栏目录，但没有将其组织成一套目录数据与验收协议。[P1-03/P1-05/P1-06 与 P2-07/P2-10](https://github.com/dxc111/html2pdf/blob/a987f8237b99f34ec6f1e5fb022ea243be8ea955/docs/pagination-requirements.md#L74-L99)

实现不能直接照搬 Paged.js 的逐页扫描：`PageWriter.serializeCurrent()` 每完成一页就序列化并移除 DOM，`finalize()` 才批量还原；paginator 完成布局后也会移除 source。需要在目标仍可定位时记录其落页信息，或在完整还原后执行映射阶段。[PageWriter](https://github.com/dxc111/html2pdf/blob/a987f8237b99f34ec6f1e5fb022ea243be8ea955/src/browser/pagination/page-writer.ts#L368-L384)、[paginator 完成路径](https://github.com/dxc111/html2pdf/blob/a987f8237b99f34ec6f1e5fb022ea243be8ea955/src/browser/pagination/paginator.ts#L428-L432)

当前 Node `page.pdf()` 调用没有显式 outline 选项或自建 Outlines 后处理；这只能证明该调用路径没有专门支持，不能据此断言任意浏览器最终 PDF 一定没有书签。[PDF 调用](https://github.com/dxc111/html2pdf/blob/a987f8237b99f34ec6f1e5fb022ea243be8ea955/src/headless/render-pdf.ts#L270-L276)

建议将下列内容作为需求细化；它们是本次基于源码的设计建议，尚未实现：

1. **统一标题树**：记录稳定 `id`、纯文本标题、级别、顺序及子项；自动收集与作者目录均归一化。明确目录自身/隐藏项排除、跨级标题、重复标题和缺失/重复 ID 规则，避免每轮重新生成身份。
2. **独立目标表**：`id → 物理页序、显示页码/格式、目标位置`。continuation 不覆盖首个有效目标；封面、前言罗马数字、正文重编号分别定义，不能混用 DOM 页索引和显示页码。
3. **有界回填循环**：生成目录 → 分页 → 更新目标页码 → 必要时重排，比较目标映射、目录占页与分页结果。首版可采用全量重排；轮数/时间预算按整个任务累计，不能每轮重新获得完整时限；达到上限返回明确不收敛诊断，不默认第二遍一定稳定。
4. **独立输出适配**：正文目录负责排版；预览侧栏使用同一树导航；PDF 分别验收链接 annotation、命名目的地及 outline 层级。先验证实际 Chromium 产物，再决定是否添加 PDF 后处理。

最小验收矩阵：目录不采集自身、目录占页从 1→2 页、长标题换行、中文/重复标题、缺失/重复/中文/特殊字符 ID、9→10 与 99→100 页码宽度变化、封面不编号与正文重置、目标前移/后移、缺失目标、跨页标题首次目标、预览跳转、PDF 内链/书签目标和不收敛退出。每类都应核对最终目标，不能仅检查页数或目录文本。

本次仅新增研究文档；未修改产品源码、依赖或需求原文，未运行构建/测试，未提交代码。
