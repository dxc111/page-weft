# 按引用位置对齐的右侧旁注：开源实现调研

调研日期：2026-09-16。

## 需求与结论

批注固定显示在纸张右侧，导出 PDF 和打印后仍可见；每条批注尽量与对应正文行对齐，拥挤时允许适度错位。右侧批注与页底脚注必须可以同时存在；“像脚注”只描述排版效果，不代表共用脚注语义、编号或输入。当前只需要已有批注的静态展示。

按段落配对的双栏、把本页注释集中罗列在右侧，都不满足逐条按引用位置对齐的要求。此前这两种方向的试改已撤回，本轮只保留调研文档。

有相近的开源实现。最适合 Pageweft 参考的是 **Paged.js margin-notes 的逐页定位机制**与 **Gwern sidenotes 的碰撞避让算法**。Typst 的 marge 也提供了印刷页面中对齐、下移与页底回推的先例。本次未找到可以直接接入、完整覆盖定位对齐、密集避让和长注跨页续排的现成 JavaScript 方案。

本次核实了第一方文档和源码，未运行这些项目的浏览器示例或验收其 PDF 输出。下面的能力结论不代表已经在 Pageweft 实现。

## 实现对比

| 实现 | 按引用位置定位 | 碰撞与页底处理 | 对当前需求的价值与限制 |
| --- | --- | --- | --- |
| [Paged.js margin-notes](https://github.com/pagedjs/pagedjs-experiments/blob/0504fe55edaa4bd21f71e6bd2c07b29bb00b81a7/--paged-margin-notes/paged-margin-notes.js) | 每页完成后记录正文中注释的纵坐标，移至页边 | 相邻注释下移避让，末条到达页底时尝试向上回推 | 最接近 HTML 分页场景；实验代码，缺少完整跨页续排 |
| [Gwern sidenotes](https://github.com/gwern/gwern.net/blob/45f3761fe215210fdec63ad7785775dc16528171/js/sidenotes.js) | 以引用的实际位置作为理想位置 | 在可用区域内调整，允许前注上移、后注下移 | 避让算法更完整；面向连续网页，长注折叠或滚动不等于 PDF 续排 |
| [Typst marge](https://typst.app/universe/package/marge/) | 以正文中的调用位置放置页边注释 | 冲突时下移，超出页底时上移并调整前注 | 有印刷排版先例；不是可直接接入的 JavaScript 组件，密集注释有多轮布局收敛限制 |
| [Obsidian Sidenotes](https://github.com/cparsell/sidenotes) | 阅读界面按锚点定位 | 按顺序将后注向下推开 | 算法简洁；PDF 导出标为实验性，导出代码按正文块组织侧栏，缺少页级回推与续排 |
| [Tufte CSS](https://edwardtufte.github.io/tufte-css/) | 行内旁注通过浮动进入右侧 | 主要依赖 CSS 浮动和清除浮动 | 可参考视觉样式；没有显式的页底回推和长注拆分算法 |

Paged.js 实验、Gwern 源码、Obsidian Sidenotes、Tufte CSS 和 marge 均声明 MIT 许可证；复用代码仍需保留原许可证和署名。

## 最值得参考的两个实现

### Paged.js：逐页收集位置，再放入右侧栏

核实版本：`0504fe55edaa4bd21f71e6bd2c07b29bb00b81a7`。

[`pagedjsNotes.finalizePage()`](https://github.com/pagedjs/pagedjs-experiments/blob/0504fe55edaa4bd21f71e6bd2c07b29bb00b81a7/--paged-margin-notes/paged-margin-notes.js) 在正文分页完成后记录注释的 `offsetTop`，移入页内的 `.renvoiBlock` 并使用绝对定位。它先向下消除相邻注释的重叠，再尝试把超出页底的末条放回页面，并调整前面的注释。[配套 CSS](https://github.com/pagedjs/pagedjs-experiments/blob/0504fe55edaa4bd21f71e6bd2c07b29bb00b81a7/--paged-margin-notes/paged-margin-notes.css) 把注释栏固定在右侧，宽度为 36mm；仓库包含可执行的 [HTML 示例](https://github.com/pagedjs/pagedjs-experiments/blob/0504fe55edaa4bd21f71e6bd2c07b29bb00b81a7/--paged-margin-notes/demo.html)。

它证明这种排版有实际实现先例，但仍有明显边界：

- 总注释高度超过页高时，只降级为流式显示，没有拆分长注或生成续页。
- 页底判断使用移动前保存的位置，可能漏掉碰撞下移引起的溢出。
- 向前回推没有累计整个冲突链的高度，密集注释需要更可靠的处理。

后两项是静态源码检查发现的风险，尚未通过运行复现。项目的 [Notes About Notes](https://pagedjs.org/posts/en/notes-about-notes/) 另有统一注释区域的设计讨论；其中的提案语法不能当作已经稳定发布的 API。

### Gwern：尽量靠近引用，同时在上下方向分担位移

核实版本：`45f3761fe215210fdec63ad7785775dc16528171`。

[`updateSidenotePositions()`](https://github.com/gwern/gwern.net/blob/45f3761fe215210fdec63ad7785775dc16528171/js/sidenotes.js#L299-L583) 先扣除跨栏元素占用的区域，再根据引用位置和空间拥挤程度选择旁注区域。碰撞时会让前面的注释上移、后面的注释下移；末条超出区域底边时，也会沿注释链回推。相比只向下堆叠，这更符合“尽量定位对齐”的要求。

但它服务于连续网页，依赖站点工具，并对长注使用折叠、滚动等交互。应借鉴位置计算原则，不应整段移植或把网页效果视为 PDF 跨页能力。[作者说明](https://gwern.net/sidenote)

## 其他边界

- Obsidian Sidenotes 的 [`resolveCollisions()`](https://github.com/cparsell/sidenotes/blob/e4a2c237bf396ba5bf77fc14ca4aa15ee9a3e5cd/src/collision.ts) 使用 `max(anchorY, nextFreeY)` 顺序下移，适合作为最小避让算法参考；其 [PDF 导出代码](https://github.com/cparsell/sidenotes/blob/e4a2c237bf396ba5bf77fc14ca4aa15ee9a3e5cd/src/print-export.ts) 按段落、列表项或标题等正文块组织注释，不能据此确认行级对齐和物理页面溢出处理。
- [Typst deixis](https://typst.app/universe/package/deixis/) 允许通过 `spillover` 把后续旁注移至下一页，但文档明确说明它不能自行创建新页。这与“拆分一条长旁注并续排”是不同能力。
- [Vivliostyle 官方脚注指南](https://docs.vivliostyle.org/en/cookbook/footnotes/) 明确其 VFM 的内置脚注模式不提供 sidenotes，旁注需要自定义 HTML/CSS。这不意味着整个生态没有第三方实现，但不能把页底脚注支持直接当成对齐旁注支持。

## 对 Pageweft 的建议

增加独立的批注输入和页级定位，保留页底脚注；仅复用文本切片、测量和分页事务等底层能力。具体共存方案见[实现方案](./side-notes-design.md)。

1. **先确定正文和旁注栏宽度，再分页。** 旁注空间会改变正文换行，必须在测量正文前预留。
2. **以引用所在行作为理想位置。** 分页后在当前页的正文片段内读取引用标记的实际行矩形，不能只取段落顶部。
3. **按实际栏宽测量注释。** 保持正文引用顺序和最小间距，先向下消除碰撞，再在页底回推；有空间时尽量减小每条注释偏离引用的距离。
4. **明确处理放不下的情况。** 注释总高度超过可用页高时，完全对齐在物理上不可满足；需要将整条注释移至后页，或把长注拆分并标注续接。两者应分别设计，不能以隐藏、裁切或网页滚动代替。
5. **接入现有分页提交与回退过程。** 批注记录和续排队列独立于 `FootnoteRegistry`；`PageWriter` 统一协调正文、脚注和批注的试排与回退，定位约束单独求解。

最小验收应覆盖：脚注与批注同页共存、稀疏批注的行级对齐、同一行多条批注、连续密集批注、页底锚点、长批注跨页、列表或表格内锚点，以及浏览器预览与导出 PDF 的一致性。

## 许可证来源

- [Paged.js experiments：MIT](https://github.com/pagedjs/pagedjs-experiments/blob/0504fe55edaa4bd21f71e6bd2c07b29bb00b81a7/LICENSE)
- [Gwern：源码文件头声明 MIT](https://github.com/gwern/gwern.net/blob/45f3761fe215210fdec63ad7785775dc16528171/js/sidenotes.js#L1-L24)
- [Obsidian Sidenotes：MIT](https://github.com/cparsell/sidenotes/blob/e4a2c237bf396ba5bf77fc14ca4aa15ee9a3e5cd/LICENSE)
- [Tufte CSS：MIT](https://github.com/edwardtufte/tufte-css/blob/gh-pages/LICENSE)
- [marge：包页面声明 MIT](https://typst.app/universe/package/marge/)
