# 命名页面：开源参考与实现范围

## 参考依据

2026-09-11 阅读了以下固定提交的源码和测试。这里只对照实现与测试设计，未运行三个上游项目的完整验收，也未据此宣称性能或兼容性优于它们。

| 来源 | 阅读位置 | 用于 Pageweft 的判断 |
| --- | --- | --- |
| Paged.js `6b0ff8089f47` | [needsPageBreak](https://github.com/pagedjs/pagedjs/blob/6b0ff8089f472a17247e44671da93d2d931e656e/src/utils/dom.js#L772)、[breaks](https://github.com/pagedjs/pagedjs/blob/6b0ff8089f472a17247e44671da93d2d931e656e/src/modules/paged-media/breaks.js#L98)、[atpage](https://github.com/pagedjs/pagedjs/blob/6b0ff8089f472a17247e44671da93d2d931e656e/src/modules/paged-media/atpage.js#L1388) | 比较相邻有效节点的页名；合并页名切换与显式断页；将页选择器与脚注区样式关联，不能把所有 `@footnote` 提升成全局样式。 |
| Vivliostyle `13d0a9c4918c` | [PageParserHandler](https://github.com/vivliostyle/vivliostyle.js/blob/13d0a9c4918cb91b97ff0253d2da5f0d2dc9de98/packages/core/src/vivliostyle/css-page.ts#L3180)、[layoutNextPage](https://github.com/vivliostyle/vivliostyle.js/blob/13d0a9c4918cb91b97ff0253d2da5f0d2dc9de98/packages/core/src/vivliostyle/ops.ts#L3090) | 页选择器有独立的名称、first/blank、left/right 优先级；先解析本页类型和样式，再选择尺寸并布局。Pageweft 用优先级元组表达这一规则。 |
| WeasyPrint `d21889a799c7` | [ParentBox.page_values](https://github.com/Kozea/WeasyPrint/blob/d21889a799c760399b9e2cd06c8bc7ad5aec7144/weasyprint/formatting_structure/boxes.py#L462)、[block_level_page_name](https://github.com/Kozea/WeasyPrint/blob/d21889a799c760399b9e2cd06c8bc7ad5aec7144/weasyprint/layout/block.py#L982)、[blank page groups tests](https://github.com/Kozea/WeasyPrint/blob/d21889a799c760399b9e2cd06c8bc7ad5aec7144/tests/layout/test_page.py#L973) | 父块传播首尾正常流子块的页名；脱离正常流的定位元素不决定页型。补空白页取所在父级页型，成对验证章节内部和章节之间的补页。 |

语义以 [CSS Paged Media 的命名页规则](https://www.w3.org/TR/css-page-3/#using-named-pages)与[页级联规则](https://www.w3.org/TR/css-page-3/#cascading-and-page-context)为基础；上游并非每个边界都行为一致。Pageweft 没有引入它们的引擎依赖，也没有复制其源代码。

## 对现有实现的增强

1. 复用 `page` / `@page`，不新增平行的 JavaScript 页型配置。相邻同名内容共页，嵌套内容退出后恢复父级名称；命名变化即使位于 `break-inside: avoid` 内也必须断页。
2. 保留 Chromium 原生 CSSOM 的声明解析。在进入 CSSOM 前只提取页选择器和 `@footnote`，防止浏览器丢弃 `:blank` 或选择器列表；保留名称大小写、转义字符、Unicode、规则顺序和 `!important`。
3. 创建每页时解析尺寸、四边边距和脚注区样式，再更新测量宽度；未使用的页型不会制造页面。页面背景用于整页预览，原生打印使用已解析的 `@page`。
4. 输出的命名页规则只描述最终纸张。正文后代的原生 `page` 被清除，防止 Chromium 再次按源名称额外断页；预览与打印共享已经分好的内容。
5. `PageGeometry.pages`、`PrintDocument.pageSizes` 向宿主提供逐页几何；实际 PDF MediaBox 与书签坐标逐页校验，旧统一尺寸快照继续兼容。
6. 用同一组混合尺寸数据适配 Playground 缩放、页眉页脚、TOC、逻辑页标签和 PDF 书签。

## 回归用例

执行 `pnpm build && node --import tsx --test test/named-pages.acceptance.ts`。全部 SDK、包消费及文档站验证执行 `pnpm check`。

- 连续同名块、祖先/默认名称恢复、首个命名子块，以及不产生有效内容的隐藏节点。
- 普通父块中的 flex/grid 块之间切换页型；这些容器内部仍按整体处理。
- 大小写、转义和中文名称；列表式选择器、组合伪类、百分比边距、print media 和 `!important`。
- 物理第一页与左右页；页名切换合并显式断页，父级与子级命名产生的不同补空白页尺寸。
- 跨页列表编号与文本完整性、横向表格的行内容和重复表头、返回纵向正文。
- 按页级联脚注分隔线和间距、续脚注避开补空白页、命名页背景。
- A5 / A4 横向混排的浏览器快照及 Node 原生 PDF、逐页 MediaBox、模板、目录、页标签和书签目标。
- Playground 的「命名页面」报告样例：封面、目录、左右装订边距正文、跨页横向附表、返回正文。

## 明确边界

- `:first` 只指文档物理第一页；命名页不自动重置页码。节起始编号与节模板继续使用 `sections`。
- 当前页序为 LTR、第一页为右页。尚未实现 RTL/竖排页序、页组 `:nth()`、running elements / named strings。
- 未实现 `@layer` 对页规则的完整级联顺序；命名页规则应直接放在顶层或已支持的 `@media` / `@supports` 中。
- 支持块流边界的页型切换。flex/grid、表格行/单元格内部不因 `page` 拆换页型；在整张表或外围块上指定横向页。
- 不是完整 CSS 页框引擎：任意页框 border/padding、裁切标记、页出血仍需独立实现。原生 margin boxes 保留浏览器能力；需要预览与打印一致的页眉页脚时使用 `pageTemplate`。
- 本地 Chromium 与 SDK 测试是当前证据；旧 Chromium、Lattics 实际 Electron、自定义协议与字体还需宿主验收。

## 宿主兼容性检查

Chromium 152.0.7977.83 已验证混合尺寸预览、原生 PDF、HTML 模板及页面背景。旧 Electron 30.5.1 / Chromium 124 的 `CSSPageRule` 不提供 margin-box 子规则，SDK 已兼容这一接口差异；命名页不依赖此接口。

Chromium 124 的混合尺寸打印未通过 MediaBox 校验，不能把“预览页型正确”当作“宿主能打印混合尺寸”。`completePdf()` 会报 `RENDER_FAILED`。可用 `Electron scripts/electron-smoke.cjs` 检查同尺寸命名页、模板和书签；加 `--mixed-pages` 检查宿主是否能打印 A5 / A4 横向混排，旧宿主会在 PDF 校验阶段明确失败。该限制也与 [Paged.js 对不同纸张分开导出的说明](https://pagedjs.org/en/documentation/5-web-design-for-print/)及其[后续基于新版 Chrome 的改进](https://pagedjs.org/posts/en/kickstarting-the-next-iteration-of-paged.js/)一致。

Lattics 使用旧内核时，仍可使用同尺寸命名页及不同边距；混合尺寸 PDF 需要验证过的打印内核，或另行实现按尺寸打印后合并的宿主流程。本次不修改 Desktop，也不通过缩放或裁切掩盖尺寸不一致。

## 本次验证结果

`pnpm check` 通过 44 项单元、86 项浏览器、18 项 Node/CLI、3 项包消费和 12 项文档检查。之后补修了 flex/grid 块边界：类型检查与构建通过，命名页、复杂分页、内容保全和 Desktop 快照共 30 项专项复测通过，其中命名页为 11 项。最终重建文档站与下载包后，全部预设和生成的浏览器/Node 接入代码两项复测通过。这些是不同阶段的检查，数量不合并为独立用例总数。

六页报告样例逐页检查了 PDF 渲染图：目录逻辑页码、页底脚注分隔线、两页横向附表及返回 A5 正文均正常；另查了有/无 HTML 模板的整页背景。最终 Electron 30 同尺寸检查通过，混合尺寸检查按上述宿主限制被拒绝。
