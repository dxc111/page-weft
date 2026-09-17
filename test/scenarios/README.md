# 真实使用场景验收

这些是合成业务文档，使用公开 API、真实 Chromium 与实际 PDF；不包含客户数据，不 mock 排版器。

| 场景 | 输入与调用方式 | 验收 |
| --- | --- | --- |
| 采购发票 | 64 行中英耗材明细、Logo、表头/表尾、普通 section 边框；浏览器与 Node 原生打印 | 明细和总计只出现一次，至少两页，无溢出，书签坐标和 MediaBox 正确 |
| 研究报告 | 封面、目录、正文脚注、A4 横向附表、DOM 页脚 | 四页尺寸与 `空/i/1/A-1` 标签，脚注一次，浏览器与 Node 页数和书签一致 |
| 费用看板 | 异步脚本、ready signal、Canvas 柱状图、实时 input 值 | 脚本仅运行一次，标题/数据更新，Canvas 转为 PNG，表单值保留，快照无 script |
| CLI 发票 | HTML 文件与内嵌 CSS，`--toc`、PDF 和 JSON 输出 | 真实子进程成功，目录标题正确，PDF 页数与几何匹配 |
| 脚本默认关闭 | 同一费用看板，不传 scripts 选项 | 两个适配器均保留 Awaiting data，不出现执行后的状态 |
| 缺失 Logo | 浏览器/Node 严格资源模式；Node 显式 fallback | 失败返回 RESOURCE_FAILED，浏览器旧预览保留；替换后报告记录 RESOURCE_ERROR/replace |

每份成功的浏览器文档都会先销毁 PaginatedView，再通过 JSON 序列化的 printDocument 在新窗口打印并调用 completePdf。这个流程验证 IPC 快照契约，不等于实际 Electron 应用或打包版本验收。

## 运行

```sh
pnpm build
pnpm test:usage
```

测试已加入 `test:browser`，因此 `pnpm check` 会包含它。不设置输出目录时，测试临时文件会清理。

保留输入、分页报告、截图及 10 份 PDF：

```sh
PAGEWEFT_SCENARIO_OUTPUT=/tmp/pageweft-usage pnpm test:usage
```

目录应专用于本组测试。重复运行覆盖同名测试产物；CLI 的 `--force` 只用于此目录。

`documents.ts` 集中保存业务输入与独立的行标识/页码预期；`usage-scenarios.acceptance.ts` 检查 DOM 内容、实际纸张内坐标、PDF 物理页尺寸、书签、脚本策略和失败恢复。

PDF 文本验收使用已有 pdfplumber 的 Python 环境运行，不是 Node 测试的隐式依赖：

```sh
python3 test/scenarios/verify-pdfs.py /tmp/pageweft-usage
```

它验证 10 份 PDF、每个 SKU/SAMPLE 标识只出现一次、每个表格续页都有表头、总计位于末页、脚注与引用同页、看板实时表单值和 Canvas 图片，以及 fallback 正文。结果保存为 `pdf-content-check.json` 和各 PDF 的文本文件。

像素验收另用 Poppler 渲染并目检中文、表格、图表和脚注。浏览器截图和结构测试不能替代最终 PDF 目检，也不代表长期性能预算已达标。
