# HTML 分页与导出

本项目把同一份静态或脚本准备后的网页内容分页，并分别交付为宿主浏览器预览和 headless PDF。

## Language

**Source Document**:
分页前的 HTML、CSS、资源与可选脚本所组成的输入文档。
_Avoid_: 页面、模板、原稿

**Stable Snapshot**:
Source Document 完成脚本准备后生成的惰性、不可继续执行脚本的分页输入。
_Avoid_: DOM 副本、HTML 字符串

**Host Browser Preview**:
由调用方浏览器独立完成并展示分页 DOM 的结果，不依赖 CLI、Node 或本地 HTTP 服务。
_Avoid_: PDF 预览、服务端预览

**Headless PDF**:
由 Node 控制的 headless 浏览器根据 Stable Snapshot 生成的 PDF 数据与分页报告。
_Avoid_: 浏览器预览、服务端预览

**Failure Policy**:
由宿主代码提供、根据结构化失败决定终止、继续、保留、跳过或替换失败节点的规则。
_Avoid_: 错误回调、异常钩子

**Fallback Fragment**:
Failure Policy 为一个失败节点返回的声明式、单次使用的替代内容。
_Avoid_: 错误 DOM、占位组件

**Physical Page**:
分页结果中按阅读顺序排列的一张纸，包含正文区域及四周边距；位置从第一张开始连续计数，不随章节编号重启。
_Avoid_: 逻辑页码、正文区域

**Page Label**:
Physical Page 对读者显示的编号文字，可以使用罗马数字、前缀或章节重启；未编号时为空，但仍保留该 Physical Page。
_Avoid_: 物理页号、目标位置

**Print Document**:
已经完成分页、可由宿主直接打印的固定文档，包含逐页纸型、Page Label 与目标位置；不需要重新分页。
_Avoid_: Source Document、Host Browser Preview
