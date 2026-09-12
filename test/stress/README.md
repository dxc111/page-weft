# 分页压力测试

先执行 `pnpm build`，再执行 `pnpm test:stress`。需要已安装的 Chromium，或设置 `CHROMIUM_EXECUTABLE_PATH`。

默认运行 146 个固定极端用例和 1,000 个随机组合（种子 24301），使用独立浏览器，不操作 Electron。固定矩阵涵盖 A4/A5 页边界、长文本、嵌套、千页文档、强制分页、合并表格、长脚注、目录、超大元素和延迟资源，包含从随机失败中缩减出的图片回归用例。其中四个为能力探测，不作为正式支持承诺。

```sh
# 仅固定矩阵，不生成 PDF
STRESS_RANDOM=0 STRESS_PDF=0 pnpm test:stress
# 按用例 ID 或 family 复现
STRESS_FILTER=edge-148-paragraph-1 pnpm test:stress
STRESS_FILTER=footnotes pnpm test:stress
# 更换随机种子、数量及产物目录
STRESS_SEED=50000 STRESS_RANDOM=1000 STRESS_OUTPUT=artifacts/stress/50000 pnpm test:stress
# 补充种子批次，避免单批随机分布遗漏某些纸张宽度
STRESS_SEED=0 STRESS_FILTER=seeded-mixed STRESS_PDF=0 pnpm test:stress
```

检查器独立核对文字及脚注内容、内联格式、ID、图片、内部链接、页边界、页码奇偶和目录定位。运行前会故意破坏文字、ID 和位置，验证检查器能够报错。正式用例失败返回退出码 1；能力探测失败单独统计。

`page-semantics` 固定用例分别验证完整纸张和无模板正文框、混合纸型、罗马/重启/前缀/空页标签。PDF 始终逐页检查完整纸张；固定纸型及标签期望独立于报告。日常浏览器门禁也故意篡改物理序号、逐页报告、纸型和标签，确保报告与输出一起错时仍能报错。

产物默认在忽略目录 `artifacts/stress/<时间>/`：

- `report.md`、`results.json`：汇总、浏览器版本、构建哈希及诊断。
- `progress.jsonl`：每个完成用例立即落盘，便于长时间运行中查看进度。
- `*.input.json`：失败输入；通过相同种子及用例 ID 重现。
- 部分用例的 HTML、截图、PDF：抽样核对实际打印页数和纸张尺寸。HTML 中测试资源地址只在测试服务存活时有效。

`STRESS_TIMEOUT_MS` 默认 20,000，计为测试预算超时，不等同于证明引擎死循环。`STRESS_FONT` 可提供字体文件；默认 macOS Arial 不存在时跳过两个字体延迟用例。

本套直接测试构建后的分页运行时。PDF 仅抽样生成；通过代表当前字体、浏览器和输入的这些断言，不代替 Desktop 集成验收或所有 CSS 的排版质量保证。先报告可复现失败，不自动修改生产代码或更新验收期望。

`INK_OUTSIDE` 使用 Range 字体度量矩形，并非实际着墨像素；只有页顶少量越界的用例需要结合字体行高及 PDF 人工判断，不能直接归为内容裁切。脚注文字与格式分别检查，丢失包装元素不等同于丢字。

深层用例生成最多 5,000 层 HTML 标签，但 Chromium 可能将解析后的 DOM 深度限制为约 512；它测试的是实际解析结果，不是 5,000 层 DOM。
