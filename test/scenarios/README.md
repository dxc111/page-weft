# 真实使用场景验收

使用公开 API、真实 Chromium、真实 HTTP 请求及实际 PDF，不 mock 排版器。发票和费用数据是合成业务文档；电力报告使用仓库已有的 OWID 数据快照。不包含客户数据。

| 场景 | 输入与调用方式 | 验收 |
| --- | --- | --- |
| 采购发票 | 64 行中英耗材明细、Logo、表头/表尾、普通 section 边框；浏览器与 Node 原生打印 | 明细和总计只出现一次，至少两页，无溢出，书签坐标和 MediaBox 正确 |
| 研究报告 | 封面、目录、正文脚注、A4 横向附表、DOM 页脚 | 四页尺寸与 `空/i/1/A-1` 标签，脚注一次，浏览器与 Node 页数和书签一致 |
| 费用看板 | 异步脚本、ready signal、Canvas 柱状图、实时 input 值 | 脚本仅运行一次，标题/数据更新，Canvas 转为 PNG，表单值保留，快照无 script |
| CLI 发票 | HTML 文件与内嵌 CSS，`--toc`、PDF 和 JSON 输出 | 真实子进程成功，目录标题正确，PDF 页数与几何匹配 |
| 脚本默认关闭 | 同一费用看板，不传 scripts 选项 | 两个适配器均保留 Awaiting data，不出现执行后的状态 |
| 缺失 Logo | 浏览器/Node 严格资源模式；Node 显式 fallback | 失败返回 RESOURCE_FAILED，浏览器旧预览保留；替换后报告记录 RESOURCE_ERROR/replace |

上表中每份成功的浏览器文档都会先销毁 PaginatedView，再通过 JSON 序列化的 printDocument 在新窗口打印并调用 completePdf。这个流程验证 IPC 快照契约，不等于实际 Electron 应用或打包版本验收。

## 进度、失败与恢复

`render-events-usage.acceptance.ts` 增加以下 9 个场景。浏览器和 Node 均通过公开 `onEvent` 收集带时间的通知；正常流程必须只有一次完成，失败或取消必须与 Promise 的错误一致，结束后不能继续发送进度。

| 场景 | 真实触发条件 | 验收 |
| --- | --- | --- |
| 长电力报告 | 24 个经济体、120 条年度观测、复杂表格和逐条复核附录，超过 120 页 | 浏览器/Node 页数一致，多轮目录排版中可见中途页数；120 个记录标识完整且各一次，横竖混排 PDF 无溢出 |
| Logo 缺失后继续 | 本机 HTTP 服务实际返回 404 | 两个适配器先通知 pending，再通知 continue，最终完成且保留警告；64 行发票明细完整 |
| Logo 缺失后替换 | 同一 HTTP 404，failurePolicy 提供替代正文 | 同一 issue ID 先 pending 后 replace；PDF 包含替代正文和所有明细 |
| 数据服务失败并恢复 | 异步 fetch 实际收到 HTTP 503，未发 ready signal；随后服务返回 200 | 实时通知脚本失败，最终 failed，无 PDF bytes，旧预览保留；重试数据和 Canvas 成功，仅执行一次输入脚本 |
| 浏览器中途取消 | 收到长文档实际页数后触发 AbortSignal | cancelled，无 completed；保留旧发票预览，同一 view 可以重试 |
| Node 中途取消 | 已有发票文件，长报告排版时触发 AbortSignal | cancelled，无 PDF bytes，原文件 SHA-256 不变；重试成功并保存修订版 |
| 排版中止 | 真实发票使用放不进页边距的 500mm 页眉 | CONTENT_OVERSIZE / layout，不发布半成品；保留旧预览并可重试 |
| 宿主保存失败 | 已获得有效 PDF，写入不存在的目录产生 ENOENT | SDK 的 completed 仅代表 bytes 就绪；保存错误由宿主处理，同一批 bytes 换路径保存后哈希不变，无需再次排版 |
| CLI 保存失败与重试 | 分别让 PDF 输出目录、JSON 报告目录不存在 | 退出码非零、stderr 有保存错误且没有“完成”；报告保存失败时 PDF 已存在，不能宣称整个命令完成；有效路径重试成功 |

长文档用逐条复核附录确保排版实际跨越进度节流间隔。短文档可能在 100ms 内排完，只收到一轮的起止页数；测试不要求每一页都发送通知。

原有四个“销毁预览后打印快照”的流程也检查 `completePdf`：在真实 PDF 完成元数据处理后仅通知一次 `completed`。

## 运行

```sh
pnpm build
pnpm test:usage
```

测试已加入 `test:browser`，因此 `pnpm check` 会包含它。不设置输出目录时，测试临时文件会清理。

保留输入、分页报告、截图、事件时间线、HTTP 请求、CLI stderr 及 18 份 PDF：

```sh
PAGEWEFT_SCENARIO_OUTPUT=/tmp/pageweft-usage pnpm test:usage
```

目录应专用于本组测试。重复运行覆盖同名测试产物；CLI 的 `--force` 只用于此目录。

`documents.ts` 和 `lifecycle-documents.ts` 保存业务输入与记录标识。原有业务产物位于输出目录根部，生命周期产物位于 `lifecycle/`；后者的 `manifest.json` 记录逐个场景结果、PDF 页数、文件哈希与文本检查预期，`environment.json` 记录浏览器版本、执行 bundle 哈希和数据来源。

PDF 文本验收使用已有 pdfplumber 的 Python 环境运行，不是 Node 测试的隐式依赖：

```sh
python3 test/scenarios/verify-pdfs.py /tmp/pageweft-usage
```

它验证 18 份 PDF：每个 SKU/SAMPLE/OBS 标识只出现一次、发票续页表头与末页总计、脚注与引用同页、看板实时表单值与 Canvas 图片、fallback 正文，以及生命周期产物的文件哈希和页数。结果保存为 `pdf-content-check.json`、各 PDF 的文本文件和可打开的 `report.html`。只运行旧测试产生的 10 份 PDF 仍可独立检查。

像素验收另用 Poppler 渲染并目检中文、表格、图表和脚注。浏览器截图和结构测试不能替代最终 PDF 目检，也不代表长期性能预算已达标。

## 浮图、复合图片与资源兼容回归

`test/visual-compat.acceptance.ts` 使用真实 Chromium 检查左右浮图的 −15°/15°/30° 旋转、文字环绕、百分比尺寸约束和负向/横向视觉诊断；复合长图同时检查最终 PDF 中存在图片对象。`test/resource-media.acceptance.ts` 覆盖 CSS 背景 404/延迟、伪元素、页面模板、image-set 密度选择、媒体清理、严格失败及静态替代内容。这两组测试已纳入 `pnpm test:browser`。

保留并检查七份最终 PDF 的四个彩色标记区、裁切及文字完整性：

```sh
PAGEWEFT_COMPAT_OUTPUT=/tmp/pageweft-compat node --import tsx --test test/visual-compat.acceptance.ts
python3 test/scenarios/verify-compat-pdfs.py /tmp/pageweft-compat
```

PDF 检查使用环境已有的 Poppler、Pillow 和 pdfplumber，不是包的运行依赖。它检查实际打印结果；`diagnostics.visualOverflow` 只测 DOM 边界，不能发现全部 Chromium 打印失绘。
