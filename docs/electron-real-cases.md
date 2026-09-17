# Electron 真实用例验收记录

2026-09-17 首轮验收未通过，不能认定测试完备或没有缺陷。新增的排版检查捕获了原有内容断言遗漏的表格逐行换页，以及标题与后续代码块分离。下文保留首轮证据；超宽表格的后续修复与复测见文末。`createToc` 空节点异常按用户要求忽略，不计入本轮阻断项。

## 场景与目标

在保持运行中的 Lattics 打开的情况下，验证文章/项目从真实导出窗口到保存 PDF 的流程；再使用实际编辑器、DesktopPaginator 和主进程打印函数验证复杂文档、资源失败、混合纸型及冻结快照。把内容完整性与排版质量分别验收。

首轮只新增测试、证据和本记录，未修改产品实现、用户文章内容或导出设置，未提交代码。首轮结束时已返回用户原来的「了解 Lattics」项目。

## 受测版本与证据

- Electron 30.5.1 / Chromium 124.0.6367.243，macOS。
- Desktop：`/Users/apple/Documents/Code/auramarker/for-release/lattics-desktop`。
- 隔离测试冻结的 SDK 来源摘要：`3081d625584f0e2521a0a4aa763732c3923a015f227aef524181856054fb1eb3`；来源基准 `8f2f5a05176a46f258be17f084e3152fa01815bc`，`dirty: true`。
- 四个冻结文件在验收结束时仍与 Desktop 磁盘文件一致；详见 `delivery.json`、`fingerprints.json`。该摘要不同于先前架构实施验收，不能混用结果。
- 真实 UI 测试针对当前运行的开发应用。未读取其内存模块指纹，因此不把磁盘指纹直接当成所有已加载 UI 模块的版本证明。
- 证据目录：[`../.tmp/electron-real-20260917-fAZleI/`](../.tmp/electron-real-20260917-fAZleI/)。脚本、固定语料、冻结 ESM、PDF、文本、报告和栅格图均在其中。

## 实际执行结果

共生成 7 份 PDF、288 个物理页。其中 5 份真实文档 PDF 共 284 页完成文本坐标扫描；另外 4 页专门检查混合纸型、书签目标、逻辑页码及元数据。

| 用例 | 实际链路 | 结果 |
| --- | --- | --- |
| 当前文章「大脑的构造、工作模式和局限」 | 应用文章导出菜单 → 预览 → 系统保存对话框 | 2 页；图片、公式、两条脚注、右侧批注保留；逐页视觉检查未见异常 |
| 项目「QA-PDF最终验收-20260916」 | 应用项目导出菜单 → 预览 → 系统保存对话框 | 53 页；120 条年度记录全部出现一次，32 个链接、13 个顶层书签；**排版不通过** |
| 固定电力研究语料 A4 | 实际编辑器 → cloneExportContent/getHTMLStr → DesktopPaginator → 实际打印函数 | 35 页；已执行内容与结构断言通过 |
| 同一语料 A5 | 同上 | 158 页；内容断言通过，**120 条短记录占用 120 页，排版不通过** |
| 图片、字体、页眉图片失败 | 同一完整语料注入坏资源 → 实际打印函数 | 36 页；三类资源警告，失败后的正文及全部年度数据保留 |
| 同纸型冻结快照 | 销毁预览 → JSON 序列化 → 实际打印函数 | 两张 A5；本地协议图片重新加载，坏图警告并继续，I/II 标签及书签目标正确 |
| 混合纸型冻结快照 | 同上 | A5 + A4 横向；实际纸宽约 148.17 / 297.01 mm，预览未横向越界 |

隔离语料使用真实编辑器节点、20 个原生图表、两处公式、24 个经济体及 120 条年度记录，包含合并表格、嵌套表格、双栏、代码、引用、参考文献和嵌入内容的静态替代。数据读取 IPC 由固定语料替代；它不是实际业务数据库验收。编辑器 JSON 在导出克隆前后相同。

五份真实文档的 PDF 文本坐标检查未发现超出物理纸张的文本项；该检查使用 2 pt 容差，不验证任意遮挡、裁剪路径或所有字形的可见区域。已经逐页查看文章的两页、项目全部 53 页缩略图，并放大核验表格、公式、脚注、批注和异常断页；A5 的异常表格页另行放大检查。未逐页高分辨率检查全部 288 页。

## 已确认的问题

### P2：超宽表格按单行缩放并逐行换页

真实项目 PDF 的物理第 17–40 页，每页只有一条经济体记录和重复表头，大部分纸面为空白。隔离 A5 PDF 的年度表同样把 120 条短记录拆成 120 页。正文和数据完整不代表此结果合格。

最小复现已经缩减为两条短记录：A5 正文区宽约 431 px、高约 658 px；表格 `min-width:460px` 时生成两页，每页表格缩放后仅高约 55 px。仅把最小宽度改为 400 px，同一表头及两行正常放在一页，高 88 px。该对照不包含脚注或批注，排除了二者占位的必要性。

原因位于表格分页的宽度失败处理：`tablePaginationSteps` 在首个候选行的 `trial.fits()` 失败后，只重建一行交给 `forcePlace` 缩放，随后无条件进入下一页。横向放不下被当作当前行片段无法继续累积，未按缩放后的几何尝试装入后续行。见 [table.ts](../src/browser/pagination/table.ts:62)、[geometry.ts](../src/browser/pagination/geometry.ts:65)。

复现入口为 `table-repro.cjs`。宽表回归退出 1，断言 `actual: 2, expected: 1`；`NARROW=1` 对照退出 0。本轮保留失败证据，未修改分页实现。

视觉证据：[真实项目第 17 页](../.tmp/electron-real-20260917-fAZleI/live-table-17.png)、[A5 第 33 页](../.tmp/electron-real-20260917-fAZleI/A5-inspect-033.png)。

### P2：真实项目标题与后续代码块分离

真实项目 PDF 的物理第 13 页末尾留下「可复核计算代码」，对应代码块从第 14 页开始。第 13 页仍有脚注，不能仅用“该页非空”或“标题存在”判断标题跟随正确。

`audit-pdfs.cjs` 对这份固定用例增加了标题与代码首行的同页检查，当前失败：`headingPage: 13, codePage: 14`。已通过 PDF 文本和放大栅格交叉确认；尚未进一步区分宿主标题样式与 SDK 跟随规则的责任。

视觉证据：[真实项目第 13 页](../.tmp/electron-real-20260917-fAZleI/live-notes-13.png)。

## 测试本身的缺口与本轮补充

原复用脚本的 `results.json` 三组均写为 `pass`，依据是内容保留、图表解码与边界、PDF 页数、链接、书签和非空页等断言。A5 一行一页仍满足这些条件，说明这组检查不能单独作为排版验收门禁。

本轮新增 `audit-pdfs.cjs`，对这份固定语料检查异常单行分页、真实项目的短表行聚合，以及代码标题跟随。新报告 `pdf-audit.json` 对真实项目和 A5 均给出 `fail`。保留原报告用于说明漏检，不覆盖原始结果或放宽断言。

`table-repro.cjs` 是独立、可重复的最小失败回归；正常宽度对照通过。两项 PDF 版式检查是此语料的验收条件，不是通用的“所有文档都应有某个页数”的限制。

隔离编辑器还记录到 `handleChartRendered` 读取空 `echartsRef.clientWidth` 的异常，堆栈指向 Desktop 编辑器交付文件 `lattics.js:128987`。`renderer-error-details.json` 保留准备阶段重跑的堆栈。20 个图表的捕获、解码和边界断言均通过，但该异常仍未被证明只属于测试环境；不能把“PDF 有图”解释为该生命周期没有问题。

## 重跑

以下命令从 Pageweft 仓库执行，使用已有 Desktop Electron 和依赖；不启动新的业务数据库实例。

```sh
# Complete fixed-corpus export; its legacy checks do not certify layout quality.
env -u ELECTRON_RUN_AS_NODE \
  /Users/apple/Documents/Code/auramarker/for-release/lattics-desktop/node_modules/.bin/electron \
  .tmp/electron-real-20260917-fAZleI/run.cjs

# Layout audit of the saved PDFs: currently exits 1.
node .tmp/electron-real-20260917-fAZleI/audit-pdfs.cjs

# Minimal wide-table regression: currently exits 1.
env -u ELECTRON_RUN_AS_NODE \
  /Users/apple/Documents/Code/auramarker/for-release/lattics-desktop/node_modules/.bin/electron \
  .tmp/electron-real-20260917-fAZleI/table-repro.cjs

# Width-only control: currently exits 0.
env -u ELECTRON_RUN_AS_NODE NARROW=1 \
  /Users/apple/Documents/Code/auramarker/for-release/lattics-desktop/node_modules/.bin/electron \
  .tmp/electron-real-20260917-fAZleI/table-repro.cjs

# Frozen snapshot, native resources and mixed paper sizes: passed.
env -u ELECTRON_RUN_AS_NODE \
  /Users/apple/Documents/Code/auramarker/for-release/lattics-desktop/node_modules/.bin/electron \
  .tmp/electron-real-20260917-fAZleI/mixed.cjs
```

## 首轮尚未完成的覆盖

- 两项已确认排版问题尚未修复；修复后必须用上述失败检查和真实项目 PDF 复测。
- 取消、重复点击保存、保存失败/磁盘不足、并发导出以及重新打开预览，未进行完整 UI 故障注入。
- 批注的实际短文本输出已验证；超长批注、批注碰撞、跨页续接、RTL 和全部开关组合未在本轮真实 UI 中穷举。
- 超长脚注跨页、引用与脚注所有混排组合、缺失引用缓存，仍需专门边界用例。现有 `page` 配置对应文档末尾注释，不能误记为页底脚注覆盖；页底脚注由其他实际场景验证。
- 实际应用没有作者正文的独立全量快照，因此完整文本逐字相等证明只覆盖隔离语料的指定数据与结构；项目中已有一篇空文章，不能把其未输出正文算作导出丢失。
- 本轮未重新执行全部 SDK 单元/浏览器检查，未验收安装包、其他操作系统、其他 Electron 版本或物理打印机。通用 Electron smoke 与 Desktop 文件打印路线不同，本轮通过的混排不扩大到所有路线。

## 超宽表格修复复测

用户授权针对「超宽表格逐行换页」分析并修复。宽度单变量对照再次重现两行两页后，在 `PageWriter.startTrial` 中复用几何缩放容器：仅当允许缩放且表格超宽时先适配正文宽度，再用缩放后的高度累计行数、决定断页。容器随行片段增长及批注栏宽度变化重新测量。不可拆内容的原有双向缩放、禁止缩放模式和 `minScale` 约束保留。

还补查了后续正文新增批注栏的情况：已排表格可能随正文变窄而跌破 `minScale`，现将该约束纳入整页试排检查。永久回归位于 `test/table-cell.acceptance.ts`，覆盖短表、120 行长表、左右页不同宽度、表头表尾、剩余高度利用、页底脚注、批注栏和缩放策略。用例先在原实现或未补全约束的实现上失败，再在最终实现通过。

证据目录：[`../.tmp/table-width-fix-splQDx/`](../.tmp/table-width-fix-splQDx/)。保留原始失败证据，未覆盖首轮目录。

| 用例 | 修复前 | 最终 SDK 复测 |
| --- | --- | --- |
| 两行短表，A5，最小宽度 460 px | 2 页 | 1 页，缩放约 93.7%，两行均保留 |
| 真实编辑器固定语料 A5 | 158 页，120 条年度记录占 120 页 | 45 页，年度记录占 8 页，每条完整出现一次 |
| 同一语料 A4 | 35 页 | 35 页，全部内容及结构断言通过 |
| 坏图片、字体、页眉图片 | 36 页 | 36 页，警告并继续，后续正文保留 |
| 销毁预览后的冻结快照 | A5 / A5；A5 / A4 横向 | 两组均通过实际 Electron 打印，本地协议图片重新加载 |

三份最终固定语料 PDF 的文本坐标检查无纸外文本，表格单元格、120 条年度记录、20 个原生图表及公式等断言通过；A5 表格第 14、15 页已放大检查。原有编辑器图表生命周期异常仍保留在报告中，没有因 PDF 断言通过而将其视为解决。

构建、类型检查和 Desktop 产物校验通过。交付来源摘要为 `3eac35f406f6a176bd0ccf82ece07e72a6312cea2977f74254515f6c953c91fe`。最终隔离测试使用的浏览器构建 SHA-256 为 `efd039aa9169bbdbdeecef99a9cfaafcaf5fe4e9475327dce2017815af4b6734`，与交付文件仅有 source map URL 名称差异；其余交付文件也逐一核验。未改动 Desktop package 中无关字段。

相关浏览器回归 116/116 通过：`table-cell`、`real-data-tables`、`annotations`、`layout-fragment`、`image-layout`、`desktop-dx`。单元测试首轮 50/51，唯一失败是受限环境无法监听本地端口（`EPERM`）；该文件在允许监听的环境重跑 4/4 通过，未修改断言。日志分别为 `regression.log`、`unit.log`、`unit-port-rerun.log`。

```sh
node --import tsx --test --test-name-pattern='packs width-scaled|retains width-scaling' test/table-cell.acceptance.ts
env -u ELECTRON_RUN_AS_NODE \
  /Users/apple/Documents/Code/auramarker/for-release/lattics-desktop/node_modules/.bin/electron \
  .tmp/table-width-fix-splQDx/table-repro.cjs
node .tmp/table-width-fix-splQDx/audit-corpus.cjs
```

### Desktop 分析表格与批注栏

真实项目的分析表格还存在第二处独立原因：`normalizeTables` 按整页正文计算外层固定像素宽度，并设置 `max-width:none`；随后批注栏缩窄正文，外层宽度没有同步变化。即使内层表格已缩放，外层仍让试排判定失败。包含真实批注锚点的 24 行分析表格在最终 SDK 上仍复现 25 页（锚点一页、每行一页），因此仅 SDK 修复不足以覆盖真实项目。

Desktop `src/renderer/public/print/desktop-paginator.esm.js` 将未旋转分析表格容器的 `max-width` 改为 `100%`；旋转容器保留 `none`。四组隔离 Electron 复测通过：A4 带批注 1 页，A5 带批注 2 页（17 + 7 行），A4 无批注 1 页，90 度旋转 2 页。24 行分别完整出现一次，溢出诊断均为 0。失败及成功日志为 `analysis-red.log`、`analysis-final.log`；可运行检查为 `analysis-table-repro.cjs`。

最终适配器 SHA-256 为 `34e9bdaeaf7a7d6977a198f2c4349d892e7bed4eba9bab4027a5bb0d68c67f51`；冻结测试副本、Desktop 文件与运行中开发服务器提供的内容一致，见 `adapter-delivery.json`。

最终适配器下重新执行 `run.cjs` 和 `audit-corpus.cjs`：A4 35 页、A5 45 页、资源失败场景 36 页均通过；120 条记录各出现一次，无纸外文本，日志为 `electron-adapter-final.log`。

运行中的 Lattics 已重新生成真实项目预览。矩阵表由原来的 24 个逐行表页变为逻辑第 14–16 页，共 3 页，分别包含 1、14、9 个经济体；可访问树中 24 个经济体完整且没有重复，已目视检查连续多行的表页。首段利用当前页剩余空间，因此仍只有中国一行；后续页面正常累计多行。目录页码只能辅助定位，不能据此推断表格仅占两页。记录见 `live-preview-check.json`。

本轮真实项目窗口响应很慢，预览完成后通过鼠标及键盘触发保存均未出现文件对话框，故新的完整项目 PDF 尚未落盘；不得将隔离语料的 PDF 通过当作这一步已完成。保持应用运行，未重启。开发服务器此前缺失，已恢复到配置端口 8059。

本次仅修复宽表分页；标题与代码块分离，以及首轮记录的其他覆盖缺口继续保留。
