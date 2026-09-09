# 在线体验示例与内容来源

核对日期：2026-09-06。参考站用于判断展示方式；内置文本的作者、版本和复用范围单独记录。模板 HTML/CSS 由 Pageweft 编写，不复制参考站的主题、图片或现代译注。

## 示例站参考

| 第一方来源 | 可观察的展示方式 | Pageweft 采用的做法 |
| --- | --- | --- |
| [WeasyPrint Samples](https://weasyprint.org/#samples) | 按报告、账单、票据、书籍等用途展示结果，并提供 PDF 与源码。 | 用文档名称和用途组织示例，让用户先看到成品，再修改 HTML/CSS。 |
| [Vivliostyle Samples](https://vivliostyle.org/samples/) | 用《爱丽丝梦游仙境》、杂志、学术文章等内容展示排版，同时标注目录、页眉、脚注等特性。 | 真实内容作主体；特性作为简短说明，不再用“第 N 段测试文字”填充。 |
| [Paged.js 示例入口源码](https://github.com/pagedjs/pagedjs/blob/main/index.html) | 示例入口列出《白鲸》前 50 章和 EPUB Loader，技术规格另列。 | 把可阅读的作品与功能测试分开，在线示例不承担穷举回归用例的职责。 |

设计判断：用途明确的内容能让访问者直接判断文章阅读、章节导航、长表查询和商务交付的效果。功能名称仍可用于说明，但不应替代文档标题。这是对上述展示方式的归纳，不是参考库对 Pageweft 能力的背书。

## 实际内置内容

| 示例 | 来源与复用范围 | 展示说明 |
| --- | --- | --- |
| 朱自清《荷塘月色》（1927） | [维基文库原文，固定版本 2570152](https://zh.wikisource.org/w/index.php?title=荷塘月色&oldid=2570152)。页面明确标注原作在美国及作者终身加 75 年以下地区属公共领域。只取朱自清原作，可用全文或明确标明节选；不带入站点说明和现代注释。 | 中文散文、段落节奏与引文。保留作者、写作年份、来源链接；截取部分时标明“节选”，简繁转换不宣称为影印原版。 |
| Lewis Carroll, *Alice’s Adventures in Wonderland*（1865） | [Project Gutenberg 书目 #11](https://www.gutenberg.org/ebooks/11)及[英文正文](https://www.gutenberg.org/cache/epub/11/pg11-images.html)。书目与正文授权信息确认英文原作在美国属于公共领域。选取前三章的原文段落，不使用现代中文译本、站点自动摘要或插图。 | 英文书籍、封面、章节和目录。写明“Excerpts from Chapters I–III”，各章取连续段落，删节处用省略标记，不冒充完整前三章。 |
| 王羲之《兰亭集序》 | [维基文库原文，固定版本 2397622](https://zh.wikisource.org/w/index.php?title=蘭亭集序&oldid=2397622)。页面明确标记古代原作属于公共领域。只取原文；Pageweft 自写简短词语注释，不复制该页现代校勘、赏析或译文。 | 古文阅读与脚注。注释署明“Pageweft 编写的阅读提示”，与王羲之原文分开；不使用书法摹本图片。 |
| HTTP 状态码速查 | [IANA HTTP Status Code Registry](https://www.iana.org/assignments/http-status-codes)，查询时注册表更新日期为 2025-09-15；[CSV 数据](https://www.iana.org/assignments/http-status-codes/http-status-codes-1.csv)。[IANA/IETF 授权说明](https://www.iana.org/help/licensing-terms)将协议注册表适用权利置于 CC0 1.0；该范围不包含所链接的 RFC 正文。 | 采用实际状态码、官方名称和参考 RFC 组成长表。标明快照日期与选取范围，RFC 提供链接，不复制整篇规范。 |
| 服务报价单 | Pageweft 原创的现实业务场景，项目、客户、日期、数量与价格均为演示数据；没有第三方客户或真实交易来源。 | 标题或页眉明确“演示数据”，展示项目明细、数量、单价、合计与交付说明；不包装为真实订单、市场报价或正式发票。 |
| 阅读空间研究（2026-09-09 新增） | Pageweft 原创；书店、研究计划与阶段发现均为虚构，山形 SVG 标识由 Pageweft 绘制。 | A5 封面、正文品牌页眉、罗马页码、独立的项目书签；不插入目录页，PDF 书签由 Node 接入代码生成。 |
| 书店访谈记录（2026-09-09 新增） | Pageweft 原创的虚构访谈与分析，不包含真实参与者资料。 | 保留同一主题的完整上下文，超长纯文本单元格跨页续排并重复表头；无法排入的不可拆内容明确报错。 |
| 夏季阅读记录（2026-09-09 新增） | Pageweft 原创；日期、阅读时长与经历均为演示数据，不依赖外部图表服务。 | 浏览器宿主绘制 Canvas 后传入文档节点；Node 接入代码显式启用绘图脚本，使用同一份绘图逻辑。图表与文字表格共用数据，playground 中的输入脚本仍禁用。 |

复用说明：公共领域标记针对原作，不表示维基文库所有现代编辑文字都属于公共领域；保留作者及来源。Project Gutenberg 的[许可解释](https://www.gutenberg.org/policy/license.html)区分原作文字与其商标/电子书包装，并明确带链接的参考、致谢不构成商标使用。因此这里只在来源区提供链接，不把其名称、电子书封面或许可页当成 Pageweft 示例内容。

## 数据与描述边界

- IANA 快照中，413 名称为 `Content Too Large`，422 为 `Unprocessable Content`，418 标为 `(Unused)`；104 是临时登记，510 标为 `OBSOLETED`。若只收录常用有效条目，排除临时、未分配、未使用和已废弃项，并明确这是选录。核对依据为[注册表](https://www.iana.org/assignments/http-status-codes)。
- 界面定位使用“文档排版与预览”，主要动作使用“生成预览”或“加载并预览”；文章、书籍、参考表和报价单体现用途。技术接口、算法说明及错误代码中的 `pagination` / `PaginatedView` 保留，避免为了文案破坏开发者接口。
- 当前在线界面提供浏览器内排版预览和可复制的接入代码，没有直接下载 PDF 按钮。PDF 导出通过 Node 的 `renderPdf` 或 CLI 完成；参见 [README 的 Node PDF 接口](../README.md#node-pdf-接口)。不能写成“在线一键下载 PDF”。
- 示例引用在文档内保留可点击来源，公开网页导入继续使用访问者提供的网址；预设文本随站点打包，不依赖第三方网站每次加载成功。
