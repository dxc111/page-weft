# 开源分页库同类缺陷 Issue 审计

> 核验日期：2026-09-02。范围：Paged.js、Vivliostyle.js，以及本仓库选型文档已列为相关对照的 WeasyPrint。只使用官方 GitHub issue、官方仓库源码/测试和官方文档。

> 同日修复状态：本审计发现的直接 Text 丢失、inline wrapper/fragment ID、固定祖先尺寸与 slice 装饰、`rowspan=0` 逻辑网格和缺少总布局时限，已由本轮源码及浏览器回归修复。下文保留发现时证据，作为回归来源；单个行/单元格自身高于一页、内层表格自身跨页仍按明确的 oversize 策略处理，尚不宣称支持任意 cell 内分页。

## 1. 结论

这些问题不是本项目独有：开源分页引擎的官方 issue 中，已经反复出现内容丢失或重复、continuation 装饰错误、复杂表格错位，以及分页极慢或不终止。重合最强的是表格和分页进度不变量。

但不能笼统地说“犯了完全相同的错误”：

- Paged.js 与本项目同属 DOM 克隆/重建路线，混合 `Text + Element`、祖先 continuation 和 ID 处理的证据最接近；其中复杂表格、split padding/margin/border 已有直接同类报告。
- Vivliostyle 有直接的 rowspan/colspan、单元格内容消失和分页不终止历史，但没有找到“只遍历 `children` 丢直接文本”或“重复 fragment ID”的精确报告。
- WeasyPrint 直接生成 PDF，不暴露分页 DOM；它在深层嵌套、rowspan 和超高 cell 上有直接同类报告，但 duplicate HTML ID 与行内 wrapper 克隆不完全可比。
- `rowspan="0"` 的特殊语义在三者的 issue 中都没有找到精确报告；Paged.js 当前源码存在可疑分支，仍只能定为“需运行夹具确认”，不能写成已证实缺陷。

因此，上游历史支持本项目当前修复优先级，却不能替代本项目自己的文本守恒、DOM 语义、截图和 PDF 验收。

## 2. 判定口径

- **精确匹配**：触发结构和失败结果与本项目同一类；除非 issue 或源码已经定位，否则仍不宣称根因相同。
- **相邻症状**：同属 fragmentation 风险，但触发条件、输出层或根因不同。
- **未找到证据**：按标题、正文和相关关键词检索官方 issue 后未命中；不表示该库一定不存在问题。
- **状态**：取核验日 GitHub 状态。`Closed` 不自动等于所有版本均已修复；`Not planned`、重复关闭和转移跟踪会单独注明。

## 3. 总览

| 本项目已证实的失败类 | Paged.js | Vivliostyle.js | WeasyPrint |
|---|---|---|---|
| 混合 block + 直接文本丢失、嵌套列表 | **强相邻**：混合 `Text + span` 跨页丢内容；无嵌套列表正文丢失精确 issue | **相邻**：匿名 block box 后断页错误；无直接文本丢失精确 issue | **未找到精确证据**：有其他结构导致的内容缺失和嵌套列表问题 |
| inline wrapper/link/ID 丢失或重复 | **部分精确**：确认过 clone 后 ID 被移除；无 wrapper 消失或 duplicate ID 精确 issue | **相邻**：PDF 内链错位、跨页文本重复；无 fragment ID 精确 issue | **未找到精确证据**：PDF 结构元素跨页身份拆分属于相邻问题 |
| continuation 重复尺寸、padding、border、overflow | **精确/强相邻**：split 装饰直接导致内容不可见；固定尺寸和 overflow 另有报告 | **相邻**：continuation 装饰或继承状态错误；无固定高度逐页复制精确 issue | **强相邻**：固定高度结合 border/padding 可截断 PDF，但不是逐页浅克隆祖先 |
| 深层嵌套、长任务、挂死 | 深度专项**无精确证据**；性能回退和非终止有直接报告 | 深度专项**无精确证据**；TOC 近似 O(n²) 和无限造页有报告 | **精确**：约 25 层 span 指数计算、约 380 层触发递归上限 |
| rowspan/colspan、嵌套表格、超高 cell | **精确**：rowspan+colspan、长 cell 均有未关闭报告 | **精确（历史、已关闭）**：内容消失、错列、overflow、错误断页 | **精确**：rowspan 当前仍有开放问题；嵌套表格和高 colspan 有历史问题 |

## 4. Paged.js

### 4.1 混合内容和列表

- **相邻，Open**：[Issue #251 — content lost in `<td>` while table across the page using v0.5.0-beta.2](https://github.com/pagedjs/pagedjs/issues/251)。`<td>firstname:<span>…</span></td>` 这种 `Text + Element` 混合结构跨页丢字段，改成统一 span 包裹后正常。它证明节点类型会影响内容守恒，但 issue 不足以证明与本项目“忽略 Text child”同根因。
- **相邻，Open**：[Issue #109 — No checks when previousSibling is assigned as LastChild](https://github.com/pagedjs/pagedjs/issues/109)。`previousSibling` 为 Text 时被当作 Element 使用并异常，直接说明分页路径需要区分 `Node` 类型。
- 嵌套列表正文丢失没有精确 issue；[Issue #135 — Nested counters not working](https://github.com/pagedjs/pagedjs/issues/135)（Open）和 [Issue #280 — Ordered list numbering over page breaks…](https://github.com/pagedjs/pagedjs/issues/280)（Open）只覆盖 counter/marker，不覆盖父项直接文本守恒。

### 4.2 行内语义、链接和 ID

- **ID 丢失精确匹配，Closed**：[Issue #240 — [Beta] Page 0 appearing in TOC](https://github.com/pagedjs/pagedjs/issues/240)。报告确认部分标题 ID 在分页克隆后被移除，TOC/交叉引用因此落到 page 0。当前固定提交的 [clone 逻辑](https://github.com/pagedjs/pagedjs/blob/6b0ff8089f472a17247e44671da93d2d931e656e/src/utils/dom.js#L559-L566)仍把 clone 的 `id` 转存到 `data-id` 后删除；这是 identity 处理证据，不等于 #240 在当前版本仍可复现。
- **相邻，Open**：[Issue #208 — Text gets duplicated when the same tokens appear near page breaks](https://github.com/pagedjs/pagedjs/issues/208) 是跨页文本重复，不是重复 ID。
- 未找到 `<a>`/`<strong>` 等 wrapper 在 Range 切片中消失或 duplicate ID 的精确 issue。

### 4.3 continuation 装饰和固定尺寸

- **精确同类，Open**：[Issue #167 — 2 bugs with paragraphs split between pages](https://github.com/pagedjs/pagedjs/issues/167)。维护者明确指出分页后 padding、margin、border-bottom 会产生额外 offset，导致整段或页尾内容不可见。
- **强相邻，Open**：[Issue #197 — content stops rendering early](https://github.com/pagedjs/pagedjs/issues/197) 涉及祖先 `overflow:hidden` 和 padding；[Issue #229 — Explicitly-sized element breaks pagination](https://github.com/pagedjs/pagedjs/issues/229) 与 [Issue #274 — Better handling for single-overflowing elements](https://github.com/pagedjs/pagedjs/issues/274) 涉及显式高度导致元素消失或后续渲染停止。
- 当前源码会[浅克隆完整祖先链](https://github.com/pagedjs/pagedjs/blob/6b0ff8089f472a17247e44671da93d2d931e656e/src/utils/dom.js#L365-L392)，默认 split CSS [只清 margin/padding](https://github.com/pagedjs/pagedjs/blob/6b0ff8089f472a17247e44671da93d2d931e656e/src/polisher/base.js#L594-L603)，没有统一清理 height、min-height、border、overflow。这与本项目风险机制接近；但未找到“400mm 祖先在每页重复”的一模一样报告。

### 4.4 性能和终止性

- 深度 50/200/500 的专项 issue 未找到。
- **强相邻，Open**：[Issue #247 — Significant performance loss between 0.4.3 and 0.5.0-beta.2](https://github.com/pagedjs/pagedjs/issues/247) 报告 flex 样例从 145ms 增至 8797ms；[Issue #340 — Chunker hangs on pages with multiple `break-inside: avoid` tables](https://github.com/pagedjs/pagedjs/issues/340) 报告原 69ms 样例回退为超过 30 秒且不结束。

### 4.5 表格

- **精确，Open**：[Issue #188 — Issues when using rowspan and colspan in 0.5.0-beta.1](https://github.com/pagedjs/pagedjs/issues/188) 包含跨页列消失、错列、JS 异常漏页和整体布局崩坏；[Issue #55 — td with colspan not correct](https://github.com/pagedjs/pagedjs/issues/55) 仍为 Open。
- **高 cell 精确症状**：[Issue #112 — Tables: page breaks not as good as browser print](https://github.com/pagedjs/pagedjs/issues/112)（Open）报告长文本 cell 跨页后初始内容消失；[Issue #61 — Table row cell with multi line content corrupts table after page break](https://github.com/pagedjs/pagedjs/issues/61) 已关闭并有历史修复。
- `rowspan=0` 没有精确 issue。当前 [rowspan 源码](https://github.com/pagedjs/pagedjs/blob/6b0ff8089f472a17247e44671da93d2d931e656e/src/utils/dom.js#L297-L332)注释承认 0 应延伸到 row group 末尾，但 active rowspan 的前置条件只接受 `rowSpan > 1`；这是代码级可疑点，必须用运行夹具确认。
- 嵌套表格没有精确 issue；官方[两页 nested table fixture](https://github.com/pagedjs/pagedjs/blob/6b0ff8089f472a17247e44671da93d2d931e656e/specs/tables/nested/nested.html#L241-L297)只证明该固定样例，不证明内层表格自身可稳定跨页。

## 5. Vivliostyle.js

- **混合内容相邻，Closed**：[Issue #1709 — Wrong break when block follows anonymous block box](https://github.com/vivliostyle/vivliostyle.js/issues/1709) 的最小样例正是直接 Text 形成 anonymous block，后接块元素；症状是断点错误而非文本丢失。[Issue #2017 — Regression: Ordered list labels are not shown](https://github.com/vivliostyle/vivliostyle.js/issues/2017)（Closed）是 marker 回归，不是嵌套列表正文丢失。
- **行内/身份相邻，Closed**：[Issue #1541 — Generated PDF has broken internal links](https://github.com/vivliostyle/vivliostyle.js/issues/1541) 是 Chromium 更新后的 PDF 内链目标错位；[Issue #1870 — Text duplication with absolute positioned box and page break](https://github.com/vivliostyle/vivliostyle.js/issues/1870) 是跨页文本重复。两者都不能证明 fragment wrapper/ID 与本项目同根因。
- **装饰相邻，Closed**：[Issue #1322 — table and div paging issues with borders](https://github.com/vivliostyle/vivliostyle.js/issues/1322) 报告跨页 div/table 底边框缺失；[Issue #548 — Inherited text-indent is ignored in continued blocks](https://github.com/vivliostyle/vivliostyle.js/issues/548) 报告 continuation 继承值丢失。官方当前明确支持 [`box-decoration-break`](https://docs.vivliostyle.org/en/reference/supported-css-features/#css-fragmentation-3)，并注明 inline 边界有 clone 行为；没有找到固定 height/min-height 被逐页复制的精确 issue。
- **性能相邻**：[Issue #1652 — Dramatic pagination performance reduction when creating TOC with page numbers](https://github.com/vivliostyle/vivliostyle.js/issues/1652) 仍为 **Open**，100+ 页文档启用 TOC 后从不足 10 秒变为约 40 秒；[Issue #1959 — v2.40 → v2.41 build regression…does not terminate](https://github.com/vivliostyle/vivliostyle.js/issues/1959)（Closed）曾表现为无界新增空白页。未找到 DOM 深度专项 issue。
- **表格精确、均 Closed**：[Issue #1403 — Table cell with rowspan may disappear after page break](https://github.com/vivliostyle/vivliostyle.js/issues/1403) 报告 rowspan cell 文本缺失；[Issue #1667 — Broken table with rowspan/colspan and footnotes](https://github.com/vivliostyle/vivliostyle.js/issues/1667) 包含 cell 重复、错列和内容消失；[Issue #1849 — Table overflow or incorrect page breaking inside cells](https://github.com/vivliostyle/vivliostyle.js/issues/1849) 覆盖高 cell 溢出和错误断点。官方 [v2.43.0 release notes](https://github.com/vivliostyle/vivliostyle.js/releases/tag/v2.43.0)还记录了“Repeat Table Headers on Nested Rowspan Continuations”修复并关闭 #1980。`rowspan=0` 未找到精确 issue。

## 6. WeasyPrint

本仓库已有开源选型文档把 WeasyPrint 列为静态服务端文档对照，因此纳入；其 PDF box/structure tree 与浏览器分页 DOM 不应混为一谈。

- **混合内容未找到精确证据**：[Issue #2469 — Page Breaks are causing content to go missing](https://github.com/Kozea/WeasyPrint/issues/2469)（Closed/Completed）的最终复现是 flex + table + forced break；[Issue #2422 — Page breaks for nested `<ul>` tags](https://github.com/Kozea/WeasyPrint/issues/2422)（Closed/Completed）也不是直接 Text 丢失。
- **行内身份未找到精确证据**：[Issue #2902 — Tagged PDF: an element spanning a page break is emitted as N separate structure elements](https://github.com/Kozea/WeasyPrint/issues/2902)（Closed/Not planned）是逻辑 PDF 结构被按页拆散的邻近报告，且没有被维护者按正常复现流程确认；它不等价于 HTML duplicate ID。
- **装饰强相邻**：[Issue #2798 — WeasyPrint truncates PDF files when HTML carries style height:100%…](https://github.com/Kozea/WeasyPrint/issues/2798) 仍为 **Open**；固定高度结合 border/padding 时，底部装饰未正确参与溢出判断，后续内容会被截断。[Issue #1310 — Margins are not repeated on tables with box-decoration-break](https://github.com/Kozea/WeasyPrint/issues/1310)（Closed/Completed）则说明 continuation margin、border、padding 必须分别服从 fragmentation/`box-decoration-break` 语义。
- **深嵌套精确**：[Issue #1013 — Infinite loop on nested spans](https://github.com/Kozea/WeasyPrint/issues/1013)（Closed/Completed）中约 25 层 span 触发指数级重复计算，后以缓存修复；[Issue #1983 — RecursionError: maximum recursion depth exceeded when converting a big Document](https://github.com/Kozea/WeasyPrint/issues/1983)（Closed/Completed）确认约 380 层嵌套触发 Python recursion limit，按极端 case 关闭并建议调用方提高上限，不是算法修复。
- **表格精确**：[Issue #1102 — Background-Color for `<td>`-element on pagebreaks](https://github.com/Kozea/WeasyPrint/issues/1102) 仍为 **Open**，rowspan cell 跨页会高度/背景溢出或塌缩；2026 年的 [Issue #2899 — `<td>` bad render with a huge rowspan](https://github.com/Kozea/WeasyPrint/issues/2899) 以 duplicate 关闭到 #1102。[Issue #1040 — Tables in tables does not go to the other page](https://github.com/Kozea/WeasyPrint/issues/1040) 是已关闭的嵌套表格内容丢失历史，通用 table-cell fragmentation 后由 [Issue #36](https://github.com/Kozea/WeasyPrint/issues/36) 完成；[Issue #1155 — High values of colspan take too much time](https://github.com/Kozea/WeasyPrint/issues/1155)（Closed/Completed）是高 colspan 性能问题。`rowspan=0` 未找到精确 issue。

## 7. 对本项目测试门禁的直接影响

1. 内容守恒夹具必须同时覆盖直接 Text、inline Element、anonymous block、嵌套列表和表格 cell，比较规范化源/输出文本及顺序，不能只检查页数和 overflow。
2. 每个 source element 需要稳定的 fragment identity；分别断言 continuation 不产生重复 HTML ID、链接仍指向首个有效目标、行内 wrapper 与 ARIA/语义结构不丢失。
3. continuation 装饰矩阵至少覆盖 `height`、`min-height`、padding、border、background、overflow、margin 和 `box-decoration-break: slice/clone`，不能用统一“保留或清除样式”规则。
4. 性能门禁加入 25、200、380、500 层 DOM，以及可制造重排/不前进的表格；每次操作都需有 progress invariant、页数/操作/时间/DOM 节点上限。
5. 表格夹具单列 `rowspan=0`、rowspan+colspan、内层表格自身跨页、超高 cell、重复 thead/tfoot，并同时做内容、逻辑列、边框、背景、截图和 PDF 文本断言。

## 8. 边界与未决项

- 本审计是 issue/source 证据审查，没有在本项目环境中安装并复跑三套上游引擎；“Closed”问题是否会在某个旧版本复现仍需固定版本夹具。
- GitHub 搜索依赖 issue 标题/正文用词；“未找到”是有限检索结论，不是不存在性证明。
- Paged.js `rowspan=0` 只完成源码静态核查；要升级为 confirmed bug，需追加最小 fixture 并验证实际分页输出。
- 上游问题证明的是风险类别和回归样本价值，不证明本项目应迁移到某个库，也不降低当前 P0 内容丢失问题的严重性。
