# 自研分页内核完整需求

> 基线日期：2026-09-01。目标是从 Paged.js、Vivliostyle 与 W3C 规范提炼实现需求，不把任一上游的行为自动视为规范。当前状态来自本仓库实现、Chrome 冒烟、PDF 文本提取与逐页渲染核验。

## Desktop 接入基线（2026-09-09）

以下按宿主接入、内容保真和专业出版能力划分交付优先级；宿主接入只依赖公开的 HTML/CSS、快照与诊断契约。接口及兼容边界见 [Desktop 接入](desktop-integration.md)。

| 优先级 | 需求 | 当前实现与验收入口 |
| --- | --- | --- |
| 接入必需 | 同一排版结果预览、打印，宿主无需另启系统 Chrome | `printDocument` + `completePdf()`；验证销毁视图后仍能打印、页数和纸型匹配、书签位置 |
| 接入必需 | Logo/文字页眉、格式化页号/总页数、封面覆盖 | `pageTemplate` DOM 模板；`numbering`/`sections` 支持起始值、前置罗马、正文重启及显示/计数分离；独立于原生 margin boxes，资源失败遵循 `resourceMode`，超出预留高度报错 |
| 接入必需 | 标题与相邻内容保持同页 | before/after avoid 整组试排；forced break 优先，超页整组有降级 decision |
| 接入必需 | 不插入目录页也生成书签；保留项目元数据层级 | 独立 `outline`，selector/titleAttribute/levelAttribute，与可见目录分别配置 |
| 内容保真 | Canvas、普通表单当前值、完整文档上下文 | 共享渲染快照；Canvas 转 PNG；class/style/lang/dir 跨 TOC 重排保留 |
| 内容保真 | 超高文本单元格跨页且保持可读 | 复用字素切片；跨行合并与嵌入对象走 oversize 策略；minScale/error 阻止不可读结果 |
| 内容保真 | 离线图片/字体与严格资源失败 | baseUrl/baseDirectory；resourceMode:error；外部 CSS 必须由调用方内联 |
| 已有基础 | 页底脚注、续页、目录收敛、取消与失败保留旧预览 | 保持现有回归；续页提示可通过 CSS 变量本地化 |
| 集成验收 | 宿主自定义协议、公式/图表静态快照、真实长文档 | 仍需在真实打包 Electron 上验证；Chrome 测试不替代该证据 |
| 后续需求 | EPUB、完整命名页、裁切标记、真正增量布局 | 需要具体产品需求后再安排，不作为当前接入前提 |

本次能力验收集中在 `test/desktop-dx.acceptance.ts`，并纳入常规 browser gate。下表旧状态中的 P0-06、P0-08、P0-10、P1-04、P2-06、P2-07 以本节和实际源码为准；固定模板不等于通用 running-content 实现，纯文本 cell 拆分不等于所有复杂单元格可拆。

## 1. 判定口径

- 上游状态：✅ 官方文档/支持表明确支持；◐ 只支持子集、依赖浏览器，或“旧支持表与当前源码”冲突；❌ 官方明确写明不支持；? 官方材料未作承诺，不能推断为支持。
- 当前状态：**已** = 有实现且有针对性验收；**部** = 有代码但语义/测试不完整；**无** = 未找到实现。当前 TypeScript 分页源码为 [paginator](../src/browser/pagination/paginator.ts)、[text](../src/browser/pagination/text.ts)、[table](../src/browser/pagination/table.ts)、[list](../src/browser/pagination/list.ts)、[footnotes](../src/browser/pagination/footnotes.ts)、[geometry](../src/browser/pagination/geometry.ts)、[PageWriter](../src/browser/pagination/page-writer.ts)，端到端样稿为 [基础 smoke](../scripts/smoke.mjs)与[列表/脚注 smoke](../scripts/list-footnote-smoke.mjs)。
- 优先级只表示交付顺序，三档均为 required：**P0** 可发布的基础分页正确性；**P1** 长文档产品能力；**P2** 专业出版、复杂 CSS 与高阶体验。
- 证据层级：W3C 规范定义目标；官方支持矩阵优先说明承诺；官方源码/测试只能证明存在实现路径。Paged.js [支持表](https://pagedjs.org/en/documentation/14-supported-feature-of-the-w3c-specifications/)写于 2019 年，与 2026 年 main 源码存在差异，冲突项一律标 ◐。
- 普通 CSS 不在分页器内重写：选择器、cascade、`@media`/`@supports`/`@layer`、变量、字体 shaping 及基础 flex/grid/transform/SVG 绘制交给固定版本 Chromium；自研层负责分页相关规则、fragmentation 和跨页状态，并用浏览器升级回归保证透传能力不退化。

规范主线：[CSS Paged Media L3](https://www.w3.org/TR/css-page-3/)（页面模型）、[CSS Fragmentation L3](https://www.w3.org/TR/css-break-3/)（分片）、[GCPM L3](https://www.w3.org/TR/css-gcpm-3/)（running content/交叉引用/脚注/书签）、[CSS Page Floats](https://drafts.csswg.org/css-page-floats/)（页浮动体）。这些文本仍有 Working Draft/实现差异，验收以固定样稿为准。

## 2. Paged.js 与 Vivliostyle 官方能力矩阵

| 能力 | Paged.js | Vivliostyle | 自研需求含义 |
|---|---|---|---|
| `@page` size/orientation/margin/bleed/marks | ✅ [矩阵](https://pagedjs.org/en/documentation/14-supported-feature-of-the-w3c-specifications/)；inside/outside margin ❌ | ✅ [CSS 表](https://docs.vivliostyle.org/en/reference/supported-css-features/) | 几何、内容区和打印纸张必须同源；bleed/marks 可后置 |
| 页选择器、命名页、page group | ◐ left/right/first/blank/nth/named 有例；named blank/nth 未完成 | ✅ left/right/recto/verso/first/blank/named；含 [page groups](https://docs.vivliostyle.org/en/cookbook/page-groups/) | 页类型是状态机输入，不是输出后补 CSS |
| 16 个 margin boxes | ◐ 基础、样式、对齐支持；computed 标为进行中 | ✅ [全部 margin boxes](https://docs.vivliostyle.org/en/reference/supported-css-features/#at-rules) | 独立布局区，参与可用正文高度与溢出诊断 |
| `break-before/after` | ◐ page/left/right/recto/verso ✅，avoid/avoid-page ❌ | ✅；[Fragmentation 表](https://docs.vivliostyle.org/en/reference/supported-css-features/#css-fragmentation-3) | 必须实现强制、避免及左右页补白的优先级 |
| `break-inside` | ◐ avoid ✅；avoid-page ❌ | ◐ 支持，但 avoid-page/column/region 均按 avoid 处理 | keep 约束要有“装不下时允许降级”的确定规则 |
| `orphans`/`widows`、box decorations | ◐ 前两者委托 Blink；`box-decoration-break` ❌ | ✅；inline 边缘装饰有“总按 clone”限制 | 基于行盒分割，定义 continuation 的 border/padding/margin |
| named strings | ◐ `string-set` 文本及 `first-except`；counter/counters/attr 与多关键字不全 | ✅ `string-set`、`string()`、`content()` | 保存每页首/末/当前字符串快照并解决回流 |
| running elements | ◐ 基本 `position:running`/`element()`；first/start/last/first-except ❌ | ✅ `running()`/`element()` | 页眉页脚使用稳定克隆，不能破坏源 ID/语义 |
| page/custom counters | ◐ page/pages ✅；`string-set` 中 counters 不全 | ✅ page/pages、counter styles；[CSS 表](https://docs.vivliostyle.org/en/reference/supported-css-features/) | counter 状态须随 break token 延续并支持页级 reset/set |
| target cross-reference | ◐ target-counter/target-text；target-counters ❌ | ✅ target-counter(s)/target-text | 需要先排版、解析目标页、再稳定重排的收敛循环 |
| 脚注 | ◐ 2019 矩阵写 ❌，但 main 有 [footnotes 模块](https://github.com/pagedjs/pagedjs/blob/6b0ff8089f472a17247e44671da93d2d931e656e/src/modules/paged-media/footnotes.js)，2026 仍有[公开问题](https://github.com/pagedjs/pagedjs/issues/320) | ✅ GCPM 与 [DPUB-ARIA 脚注](https://docs.vivliostyle.org/en/cookbook/footnotes/) | 脚注区与正文竞争高度，必须联合求解并防振荡 |
| page floats | ? 支持矩阵未列专用 page-float 能力 | ✅ `float-reference`、snap/block/inline 方向及 clear，[CSS 表](https://docs.vivliostyle.org/en/reference/supported-css-features/#css-page-floats) | 需候选位置、延后队列、锚点顺序和防饿死策略 |
| 普通表格、thead/tfoot | ◐ 源码有 table break/rebuild；存在 [avoid 表格挂起](https://github.com/pagedjs/pagedjs/issues/340) | ◐ 有大量实现/回归修复；并非“任意表格保证正确” | 行组是不可拆候选；thead/tfoot 与 `repeat-on-break` 按 CSS 语义重复，普通汇总行仅在终片 |
| rowspan/colspan/嵌套表 | ◐ main 有 [rowspan rebuild](https://github.com/pagedjs/pagedjs/blob/6b0ff8089f472a17247e44671da93d2d931e656e/src/utils/dom.js)，仍有[已知缺列/崩溃问题](https://github.com/pagedjs/pagedjs/issues/188) | ◐ v2.43 修复[嵌套 rowspan continuation 表头](https://github.com/vivliostyle/vivliostyle.js/releases/tag/v2.43.0) | 建立逻辑网格和跨页占位，不能只比较当前行 cells.length |
| 长文本、行内元素、伪元素 | ◐ DOM Range/BreakToken；分页结果仍受浏览器行盒影响 | ✅ CSS text/inline/pseudo-elements，仍由浏览器承接部分属性 | 分割点必须落在合法 grapheme/行边界并保留 inline tree |
| 图片、`picture`、SVG | ◐ 浏览器能力；官方 hooks 文档给图片等待/分类示例 | ✅ CSS Images/SVG；v2.42.1 增加 `picture/source` 修复 | 固有尺寸、加载失败、跨页策略、矢量输出分别验收 |
| transform/zoom/fixed/out-of-flow | ◐ 不在 Paged 支持表；依赖浏览器和自定义 hook | ◐ transform 明确支持；Viewer zoom 仅视图缩放；fixed/float 有引擎规则 | 同时计算 layout/visual bounds，区分预览缩放与内容缩放 |
| flex/grid | ◐ 浏览器可布局，但无分页承诺；beta 有 [flex 性能回归](https://github.com/pagedjs/pagedjs/issues/247) | ◐ Flex 明确列出；Grid 未列入专门支持项，未处理属性由浏览器承担 | P1 保证原子保真；内部 fragmentation 单列 P2 |
| multicol | ? 无明确完整支持矩阵 | ◐ [root/non-root multicol](https://docs.vivliostyle.org/en/reference/supported-css-features/#css-multi-column-layout-1)有不同实现与限制 | 页/栏两级 fragmentainer、column-span 与 break 优先级分开建模 |
| writing modes/CJK/ruby/bidi | ? 主要随浏览器，Paged 专项承诺不足 | ✅ writing-mode/text-orientation/ruby/unicode-bidi，[CSS 表](https://docs.vivliostyle.org/en/reference/supported-css-features/#css-writing-modes-3) | 所有几何用 logical axes；断行以 grapheme/CJK 规则为准 |
| 链接、TOC、PDF bookmarks | ◐ core 提供 target 引用；pagedjs-cli 用 pdf-lib 生成 outline，见[源码核对](toc-implementation-research.md) | ✅ [TOC 生成](https://docs.vivliostyle.org/en/cli/toc-page/)并可从 TOC 生成书签 | fragment ID 映射、内部链接、TOC 页码和 PDF outline 分层实现 |
| 字体与资源 | ◐ 浏览器资源；[入门](https://pagedjs.org/en/documentation/2-getting-started-with-paged.js/)要求资源加载后分页 | ✅ `@font-face`/unicode-range；Viewer 有 [CORS 限制](https://docs.vivliostyle.org/en/viewer/vivliostyle-viewer/) | 资产解析、超时、确定性 fallback 与 ready barrier 是内核契约 |
| 预览/渐进布局 | ◐ Previewer 输出全 flow，可逐页 hook；无公开编辑 delta API | ◐ [`renderAllPages=false`](https://docs.vivliostyle.org/en/viewer/vivliostyle-viewer/)快速加载但页数粗略，不是完整虚拟化 | revision/cancel/stale-result、首屏与精确全量必须分开 |
| hooks/扩展点 | ✅ [parse/layout/overflow/break/render hooks](https://pagedjs.org/en/documentation/10-handlers-hooks-and-custom-javascript/) | ◐ [`plugin.registerHook`](https://docs.vivliostyle.org/en/reference/api/)存在，但公开文档只明确 pagination progress hook | 事件只暴露只读快照；扩展异常、耗时和 DOM 修改均受控 |
| 可访问性 | ? 无 tagged PDF 承诺；维护者说明分页预览不能替代单页 HTML 的可访问性 | ◐ 支持 DPUB-ARIA 语义脚注；未据此推断最终 PDF/UA 合规 | 克隆后语义树、阅读顺序、语言、alt、链接与标签需独立验收 |
| 错误诊断/回归 | ◐ overflow/break hooks + PDF image specs；错误格式未标准化 | ◐ debug/progress hooks + WPT/视觉回归；仍有布局 hang 修复 | 结构化 reason code、节点定位、降级记录、循环守卫与最小复现 |

## 3. P0：基础正确性

| ID | 需求与官方依据 | 最小验收样例 | 当前状态 |
|---|---|---|---|
| P0-01 | 输入在 `print` cascade 下形成不可变快照；分页前等待字体/图片或明确失败。[Paged 入门](https://pagedjs.org/en/documentation/2-getting-started-with-paged.js/)、[V 字体/print media](https://docs.vivliostyle.org/en/reference/supported-css-features/#media-queries) | `@media screen/print` 相反高度 + 延迟字体/图片；页数只由 print 结果决定，404 有诊断 | **部**：已切 print、等 font/img；外部资源直接阻断，无资产契约 |
| P0-02 | 页面几何统一支持任意长度 size、标准纸张、portrait/landscape、四边 margin；规则见 [Page 3](https://www.w3.org/TR/css-page-3/#page-size-prop) | A5 自定义 148×210mm、横向、四边不同 margin；DOM 内容区与 PDF MediaBox 一致 | **部**：支持 A/B/C/JIS-B、常用北美纸张、绝对长度、方向与四边 margin；命名/伪类页逐页解析可变几何，验证混合尺寸 PDF MediaBox。任意表达式 size 与完整页框模型仍未覆盖 |
| P0-03 | 建立 source node → fragment → page 的稳定身份映射，重复 fragment 不产生重复 ID；符合 [Fragmentation 模型](https://www.w3.org/TR/css-break-3/#fragmentation-model) | 三层嵌套节点跨 4 页；源 ID 唯一，所有 continuation 可追溯，选择器不因包装失效 | **部**：会重建祖先/移除后续 ID，但无稳定 fragment map |
| P0-04 | 普通块递归分片，正确处理 margin collapse、padding/border/background 和 `box-decoration-break`。[Break 3](https://www.w3.org/TR/css-break-3/#break-decoration) | 带圆角、背景、上下 margin 的嵌套 section 跨页；slice/clone 各有像素基线 | **部**：递归拆子节点并清部分 margin；无 decoration/margin collapse 语义 |
| P0-05 | 完整 forced break：page/left/right/recto/verso；按优先级插入 blank page。[Break 3](https://www.w3.org/TR/css-break-3/#forced-breaks) | 连续 left/right/recto/verso，验证页码奇偶、空白页及空白页样式 | **已**：延迟 break 约束、左右页补白、文末 break 消除和结构化决策均有 Chrome 冒烟 |
| P0-06 | `break-before/after/inside: avoid/avoid-page` 与“装不下时降级”规则。[Break 3](https://www.w3.org/TR/css-break-3/#unforced-breaks) | 标题+首段 keep-with-next、短卡片 avoid、超一页 avoid；不死循环且降级有 reason | **部**：仅 `break-inside` 阻止容器递归；before/after avoid 未实现 |
| P0-07 | 按浏览器行盒寻找文本断点，遵守 `orphans`/`widows`、grapheme、`<wbr>`、NBSP 与 inline tree。[Break 3](https://www.w3.org/TR/css-break-3/#widows-orphans) | 中英混排、emoji ZWJ、链接/强调跨页；每页行数满足 3/3 且复制文本不损坏 | **部**：已用 `Intl.Segmenter`、Range 行盒、孤寡行约束和可恢复二分保留 inline tree；缺 emoji/`<wbr>`/NBSP 专项 PDF 断言 |
| P0-08 | 单页放不下的不可拆对象必须有 move/scale/overflow/error 策略和下限，不可无限分页。[Break 3](https://www.w3.org/TR/css-break-3/#breaking-rules) | 400mm 图、超长 `pre`、不可拆卡片；每种策略输出稳定、缩放比和节点定位 | **部**：scale/overflow 与 warning 已有；无最小比例/错误模式 |
| P0-09 | 表格按行/row group 分页；thead/tfoot 及 [`repeat-on-break`](https://docs.vivliostyle.org/en/reference/supported-css-features/#css-repeated-headers-and-footers) 按声明重复，非重复汇总行只随终片 | 100 行、多 tbody、caption/colgroup、重复/非重复 thead/tfoot；列宽/边框稳定，无丢行重行 | **部**：已验 rowspan/colspan 网格、超长文本/列表/代码单元格、嵌套表格行分页与图片比例；thead 重复，超高表头转正文并警告，tfoot/底部 caption 保留在终片。嵌套内层超高行仍走 oversize 策略，未实现声明式 `repeat-on-break` |
| P0-10 | rowspan/colspan 建逻辑网格；跨页 rowspan 要么整组移动，要么生成正确 continuation；超高 cell 可内部拆分 | 2×/24× rowspan 混合 colspan，跨 3 页；每格内容/边界与逻辑列一致，[P 上游问题](https://github.com/pagedjs/pagedjs/issues/188)不复现 | **部**：把 rowspan 覆盖行绑定为不可拆组；无 cell 内拆分/复杂嵌套 |
| P0-11 | IMG/picture/SVG 按 intrinsic ratio、object-fit 和加载状态布局；不得把 SVG 栅格化。[V CSS Images/SVG](https://docs.vivliostyle.org/en/reference/supported-css-features/#scalable-vector-graphics-svg-2) | data URL、坏图、迟到图、viewBox SVG、跨页 figure；PDF 放大仍为矢量 | **部**：IMG/SVG 原子、等 image.decode；picture/坏图/矢量未专项验收 |
| P0-12 | 溢出检测同时覆盖 layout 与 visual bounds，二维 transform 后仍正确；依据 [CSS Transforms](https://www.w3.org/TR/css-transforms-1/) | scale/translate/rotate 后触碰四边；不裁切、不误多页，诊断报告视觉矩形 | **部**：扫描后代 rect，覆盖 scale/translate；rotate/3D/跨页容器未保证 |
| P0-13 | 字体 shaping 交给 Chrome，但内核必须锁字体、locale、fallback 并在 ready 后测量。[V `@font-face`](https://docs.vivliostyle.org/en/reference/supported-css-features/#css-fonts-3) | CJK/emoji/连字/可变字体加载前后；页数不漂移，缺字/替代字体可诊断 | **部**：等 `document.fonts.ready`；远程字体被阻断且无上传/fallback 报告 |
| P0-14 | 每次分页有最大页数/迭代/DOM 节点/时间预算和循环进度不变量；上游已有 [Paged 表格挂起](https://github.com/pagedjs/pagedjs/issues/340) | 恶意 avoid、零高盒、超长表格；在预算内成功或以结构化错误停止 | **部**：已有可注入页数/操作上限，Node AbortSignal 会关闭本次 headless 浏览器；DOM 节点硬上限与分页热路径中的更细粒度取消仍缺 |
| P0-15 | 结构化诊断至少含 code、source selector/ref、page、decision、measured/available bounds、fallback；hooks 参考 [Paged overflow/break](https://pagedjs.org/en/documentation/10-handlers-hooks-and-custom-javascript/) | 超高图、坏资源、强制 break 冲突、表格降级；UI 可定位原节点并复现 | **部**：超高缩放/溢出、补白和坏图已有 code/sourceRef/page/decision；尚缺统一 measured/available bounds、selector 与完整决策链 |
| P0-16 | 性能是分页模块 interface 的一部分：固定基准机/Chrome/字体/语料，约束首屏、全量、增量、P95、长任务、峰值内存和 DOM 节点；禁止每个候选重扫整页或整棵子树 | 10/100/500 页文本、表格、图片和混合语料各跑冷热 10 次；发布不得超过已批准绝对预算，P95 时间/内存不得回退 10% | **部**：已有版本化预算、10/100/500 页门禁、批次/几何/DOM/Chrome 指标，已移除全页扫描并优化表格试排；50ms 长任务门禁仍失败，不能宣称达标 |
| P0-17 | `ol`/`ul` 与任意深度嵌套列表跨页时保持 marker、缩进和隐式 `list-item` counter；遵守 `start`、`reversed`、`li[value]`。[CSS Lists 3](https://www.w3.org/TR/css-lists-3/#declaring-a-list-item) | 三层列表跨 5 页，父项只显示一次 marker，continuation 保持缩进；正序/倒序/value 的每页首项正确 | **已**：PageWriter 在提交点记录容器 continuation，有序列表片段重新计算首项 ordinal；A5 五页 PDF 覆盖 start/reversed/value 与父项跨页 |

## 4. P1：长文档产品能力

| ID | 需求与官方依据 | 最小验收样例 | 当前状态 |
|---|---|---|---|
| P1-01 | `:first/:left/:right/:blank`、named pages 和 `page` 属性，页面状态按 [Page 3](https://www.w3.org/TR/css-page-3/#using-named-pages)传播 | 封面、章首、横向表、故意 blank；每类尺寸/边距/背景正确 | **部**：已实现块流命名页传播、四类物理页伪类、列表/组合选择器、可变尺寸/边距/背景、父级空白页与命名脚注区级联。已覆盖混合尺寸预览/PDF/书签/模板；RTL 页序、页组 `:nth()`、`@layer` 与完整页框仍缺，见[实现记录](named-pages-implementation.md) |
| P1-02 | 16 个 margin boxes 参与尺寸计算，支持 content、边框背景、对齐、溢出；见 [Page 3 margin boxes](https://www.w3.org/TR/css-page-3/#margin-boxes) | 四边各放长短内容、页码和图标；正文不得与 margin box 重叠 | **部**：把标准 margin boxes 交给 Chrome 131+ 原生打印实现，已对 top/bottom 做 3 页文本和图像验收；16 区、溢出与伪类组合矩阵未完成 |
| P1-03 | page/pages、自定义 counter、`@counter-style` 与生成内容在 fragment、blank、named page 间 reset/set/increment 正确。[Page counters](https://www.w3.org/TR/css-page-3/#page-based-counters) | 罗马前言+阿拉伯正文+附录重置，`::before`/`attr()` 生成编号；TOC 与 margin box 一致 | **部**：原生 margin box 的 `page/pages` 已验证 1/3～3/3；显式 `numbering`/`sections` 统一 DOM 模板、TOC 和 PDF 逻辑页标签，覆盖罗马/中文/前缀/重启/不编号；通用 CSS counter/reset/set、blank/named page 组合尚未验收 |
| P1-04 | named strings/running elements 支持 first/start/last/first-except，并在重排后稳定。[GCPM](https://www.w3.org/TR/css-gcpm-3/#running-headers-and-footers) | 章节标题跨页、章首页空页眉、左右页不同；长标题可控截断 | **无** |
| P1-05 | target-counter(s)/target-text 建立目标索引和收敛重排，`leader()` 生成目录引导线，检测页码位数引发的振荡。[GCPM cross refs](https://www.w3.org/TR/css-gcpm-3/#cross-references) | 多级 TOC 的点线+目标标题+页码，“第 9/10 页”宽度变化；最多 N 轮收敛，否则诊断 | **部**：`toc` 自动/作者目录、目标索引、点线样式、共享预算和有界重排已实现；覆盖 9/10、99/100 及数字变宽引发 4 轮收敛；新增逻辑标签及多页罗马目录收敛；不支持通用 CSS target 函数与 leader() |
| P1-06 | 内外链、内部锚点、TOC 与 PDF outline 分开建模；书签属性见 [GCPM bookmarks](https://www.w3.org/TR/css-gcpm-3/#bookmarks) | 点击 30 个跨页锚点、重复标题、中文书签；目标页和 outline 层级正确 | **部**：TOC 共享树驱动文内链接、PDF 内链及 outline；已验重复标题、中文 ID/书签、作者层级、Node/CLI/Electron 物理页目标；PDF PageLabels 与逻辑页脚一致，含无 outline 的文档；未覆盖全部 GCPM bookmark 属性和阅读器组合 |
| P1-07 | `position:fixed`、普通 float 与 absolute/out-of-flow 定义分页归属和重复规则 | fixed 水印/页眉、左右 float、absolute 注释跨页；不遮正文、不重复 ID | **无**：普通 float/fixed 仅由 clone/browser 偶然呈现 |
| P1-08 | root/non-root multicol 建两级 fragmentainer，处理 column-fill/span 与 page/column break。[V multicol 限制](https://docs.vivliostyle.org/en/reference/supported-css-features/#css-multi-column-layout-1) | 两栏文章跨 3 页，栏中 footnote/表格/column-span；阅读顺序正确 | **无** |
| P1-09 | flex/grid 至少“原子保真”：若单页可容纳必须保持浏览器结果；超页要明确 move/scale/error，不能静默拆坏 | flex wrap、grid span/auto-placement、嵌套文本；截图与 Chrome 基线一致 | **部**：Grid/Flex 保留原 display、列宽和视觉顺序，在可分行边界利用当前页空间；并排文本沿各自内容继续。超宽、变换和暂不支持的布局仍遵守 oversize 策略，详见 P2-04 |
| P1-10 | 全部几何以 logical block/inline axes 表达；支持 vertical-rl/lr、CJK 禁则、ruby、bidi。[Writing Modes](https://www.w3.org/TR/css-writing-modes-3/)、[Ruby](https://www.w3.org/TR/css-ruby-1/) | 竖排日中混排+ruby+阿拉伯数字+bidi；断页方向、页序、复制顺序正确 | **无**：算法硬编码 bottom/right 与横排字符切分 |
| P1-11 | 预览协议含 monotonic revision、取消/丢弃 stale result、首屏进度、全量精确模式；参考 [V renderAllPages](https://docs.vivliostyle.org/en/viewer/vivliostyle-viewer/) | 500 页输入连续编辑 20 次；只显示最新 revision，首屏/全量分别计时 | **部**：PaginatedView 已用 monotonic revision 实现 latest-wins，并拒绝 stale Promise；尚未中断所有底层准备工作，也无首屏/增量模式 |
| P1-12 | 提供自有、版本化的语义扩展 interface：输入阶段产生受校验 Patch，布局阶段只读观察 Decision/PageSummary；参考 [Paged hooks](https://pagedjs.org/en/documentation/10-handlers-hooks-and-custom-javascript/)覆盖的能力，但不照搬名称、调用顺序或 live DOM 修改模型 | 两扩展按确定顺序改输入/记录 break；能力声明、超时、异常和版本不兼容均隔离，不得写坏 live DOM/内核状态 | **部**：已有 apiVersion 1、确定顺序输入转换、深冻结隔离观察快照及观察异常隔离；Patch 冲突、能力声明和扩展耗时预算未实现 |
| P1-13 | 克隆/拆分后保留语义元素、ARIA、lang、alt、阅读顺序与 focus/link target；DPUB 角色见 [DPUB-ARIA 1.1](https://www.w3.org/TR/dpub-aria-1.1/) | heading/list/table/figure/footnote 的可访问树与源文档等价；重复内容隐藏或正确标记 | **部**：大多属性随 clone 保留；无语义树验收，重复 thead/running 策略未定义 |

## 5. P2：专业出版与复杂布局

| ID | 需求与官方依据 | 最小验收样例 | 当前状态 |
|---|---|---|---|
| P2-01 | bleed/crop/cross marks、page group、`:nth()` 与 inside/outside 逻辑边距 | 骑马订册 16 页，3mm bleed、crop marks、左右页装订边；与 [Page 3](https://www.w3.org/TR/css-page-3/)基线一致 | **无** |
| P2-02 | GCPM 脚注区、call/marker、display、policy、跨页脚注和计数器；[GCPM footnotes](https://www.w3.org/TR/css-gcpm-3/#footnotes) | 一页 0/1/8 个脚注、超长脚注、脚注内列表/链接；正文/脚注联合收敛 | **部**：支持 `float: footnote`/DPUB-ARIA、`@footnote` 区域样式、block/inline/compact、auto/line/block 和文本脚注 continuation；候选事务与续页 cursor 已用 A5 六页样稿验证，5 个 PDF 链接目标完整。已补命名/伪类页区域 cascade 与续脚注避开补空白页；自定义 counter/pseudo，以及表格/图片脚注内部切片仍缺 |
| P2-03 | page/column floats 候选位置、clear、defer、锚点顺序、最大延后页数；[Page Floats](https://drafts.csswg.org/css-page-floats/) | top/bottom/snap 双图竞争 + 跨栏图；不乱序、不饿死、无法放置时报错 | **无** |
| P2-04 | flex/grid 内部真正 fragmentation，遵守 item order、span、baseline 与 break 规则 | 超页 flex column、12 行 grid、item 内表格；无重叠/丢项，DOM 阅读序不变 | **部**：支持常见横排 Grid、嵌套单项 Grid、完整跨行组，以及纵向/反向/换行 Flex；保留已解析列宽与 item 顺序，支持并排图文内容流、图片整体换页、栏内表格按行续排、forced/avoid 行边界和脚注事务。跨行组内部切分、subgrid、竖排、Flex 纵向换列、跨页宽度改变导致的换行重组仍未完成。回归见 `layout-fragment.acceptance.ts` |
| P2-05 | rotate/skew/3D、`transform-box`、内容 `zoom` 与跨页 transformed container 有规范化策略 | 四角旋转越界、嵌套 scale+rotate、zoom 50/200%；visual bounds 与截图一致 | **部**：只承诺常见二维 scale/translate |
| P2-06 | SVG use/filter/mask、canvas 静态快照、MathML 与 form controls 的矢量/语义输出 | 复杂 SVG、MathML、checkbox/input；输出不空白，打印与预览一致 | **部**：SVG/canvas 只作为原子 DOM，脚本被移除，未专项验证 |
| P2-07 | PDF tagged/outline/附件/PDF-A/UA 属于导出层，但分页器必须提供语义与页目标映射；CDP 提供实验性 [tagged/outline](https://chromedevtools.github.io/devtools-protocol/tot/Page/#method-printToPDF) | PAC/veraPDF + 阅读器验证 heading/list/table/link、书签和语言；失败不可宣称合规 | **部**：启用 toc 时由导出层写入 PDF outline，目标取最终分页 ID；tagged、附件、PDF-A/UA 与 PAC/veraPDF 尚未验收 |
| P2-08 | 真正增量布局：从最早受影响 break token 继续，缓存必须包含 counter/string/float/table/font 状态；公开 API 对照 [V pagination progress](https://docs.vivliostyle.org/en/reference/api/) | 修改第 250/500 页一字；前 249 页节点/哈希复用，结果与全量排版一致 | **无** |
| P2-09 | 支持单/多 HTML、Web Publication 与 EPUB 输入，统一解析 manifest/TOC、资源基址、spine 顺序和 LTR/RTL page progression；对标 [V Viewer 文档类型](https://docs.vivliostyle.org/en/viewer/vivliostyle-viewer/) | 三章多 HTML、WebPub manifest、含竖排章节的 EPUB；跨文档链接/计数/命名页连续且资源可复现 | **无**：当前只接收单段 HTML/CSS 字符串 |
| P2-10 | 提供分页 DOM Viewer：单页/对页/自动对页、缩放、页内导航、TOC、全量/快速预览模式；对标 [V CoreViewer API](https://docs.vivliostyle.org/en/reference/api/) 与 [Paged Previewer](https://github.com/pagedjs/pagedjs#npm-module) | 500 页文档首屏可交互，切换 spread/zoom/TOC；精确导出前强制完成全量分页 | **部**：PaginatedView 独立输出分页 DOM，正文目录支持目标跳转；spread/zoom、虚拟化和快速模式未实现 |

## 6. 执行编排与分页热路径边界

输入 Schema 只负责边界校验；浏览器和 Node 用普通 Promise、AbortSignal 与显式参数编排。分页热路径保持普通 JavaScript 可恢复状态机，几何读取集中、DOM 写入批处理；资源 ready 与 Stable Snapshot 是进入状态机前的异步 barrier。Node Adapter 管理 Puppeteer BrowserContext 与浏览器关闭，PaginatedView 管理 revision 和 iframe；两者都不把生命周期逻辑放进分页模块，也不使用 service locator。

## 7. 实施顺序与 Definition of Done

1. 先完成 P0-03～P0-07 的统一 break token/line-box 模型，再加页面状态；不要在现有字符二分和布尔 `fits` 上逐项堆特殊分支。
2. 表格与普通块共享 continuation 协议，但表格额外维护逻辑网格/rowspan；页眉页脚、counter、string、float 都进入同一不可变 page state。
3. 每项完成必须同时拥有：最小 HTML/CSS fixture、分页 DOM 结构断言、逐页截图 diff、PDF 文本/链接检查、超时/不变量断言。上游截图只能作参考，不能替代本项目基线。
4. P0 DoD：本表所有 P0 样例通过，500 页语料无挂起/丢重内容；P1 DoD：页类型、running/cross-ref、竖排与预览 revision 通过；P2 DoD：专业出版、复杂布局、增量、多文档与 Viewer 样例全部通过。任何阶段未实现的 required 能力必须返回明确诊断而非静默近似。
