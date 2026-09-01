# 自研分页架构

## 1. 约束与目标

html2pdf-studio 从 W3C 规范以及 Paged.js、Vivliostyle 的公开能力和已知问题提炼需求，但不复制、翻译或移植其源码、内部类、调用顺序和数据结构。实现依据是规范、独立设计、黑盒样稿及本项目基准；研究来源保留引用，运行时不依赖第三方分页/HTML→PDF 库。

Chrome 负责标准 CSS cascade、字体 shaping、基础布局测量和 PDF 编码；本项目负责分页规则、fragmentation、跨页状态、预览和诊断。目标能力见[完整需求](pagination-requirements.md)，优先级表示交付顺序而非永久排除。

架构必须同时满足：

- correctness：相同输入、Chrome、字体和资源产生确定结果；
- performance：复杂度、首屏、全量、增量、内存和长任务属于 interface 契约；
- extensibility：新增脚注、浮动体或输入格式不要求修改调用方；
- testability：调用方与测试跨越相同 seam，不通过私有 DOM 结构断言实现；
- reviewability：按可独立理解和回滚的小步交付，单步通常不超过 200 行。

## 2. 数据流

```text
Studio / HTTP / CLI
        │ RenderInput
        ▼
Effect Render Module ──> Chrome Session Module ──> print-media DocumentSnapshot
        │                                             │
        │                                      Pagination Module
        │                                  step(budget) / invalidate(change)
        │                                             │
        ├──────── Preview Adapter <── FragmentPlan ───┤
        └──────── PDF Adapter ───────> export DOM ────┘
```

服务端不引入 Playwright/Puppeteer。Chrome Session Module 隐藏启动、target、CDP、取消和关闭；分页模块不知道 CDP，调用方也不知道文本、表格、脚注等内部策略。

## 3. 深模块与最小 interface

### Document Module

```ts
prepare(input, resourcePolicy, signal): Promise<DocumentSnapshot>
```

它隐藏解析、清洗、print cascade、资源 ready、稳定 source ref、page-rule 索引和初始几何。`DocumentSnapshot` 不暴露可被调用方任意修改的 live DOM，只提供分页模块所需的只读句柄、版本和资源 epoch。

### Pagination Module

```ts
begin(snapshot, options): LayoutRun
run.step(budget): LayoutBatch
run.invalidate(changeSet): LayoutRun
```

这是核心深模块。`step` 在给定时间/页数预算内推进状态机，返回新增/替换页面、进度、checkpoint 和诊断；交互预览与全量导出共用相同语义。文本、表格、replaced element、脚注、浮动体和多栏只是内部 seam，不成为调用方配置的策略对象。

`LayoutRun` 的必要状态：

- `FlowCursor`：源位置和合法 continuation；
- `PageState`：页类型、奇偶、counter、string、running、footnote、float；
- `FragmentPlan`：source ref、fragment range、目标页和 materialization 指令；
- `Checkpoint`：可恢复的 cursor/page state/resource epoch；
- `ProgressInvariant`：每步必须消费源内容、完成页面或产生终止错误。

### Output Module

```ts
materialize(plan, target): MaterializedPages
exportPdf(pages, options, signal): Promise<RenderOutput>
```

预览 adapter 只物化视口附近页面；PDF adapter 物化全部精确页面后调用 Chrome 打印。两者消费同一 `FragmentPlan`，不得各自重新决定断点。

## 4. 依赖注入与 seam 纪律

依赖注入用于真实变化点，不使用全局 registry、service locator 或“每个类一个 interface”。一个 adapter 的假想 seam 不公开；生产/测试或交互/导出确有不同实现时才建立 seam。

| Seam | Interface 责任 | Adapter |
|---|---|---|
| Resource resolver | 解析 data/file/package/受控 URL，返回内容、MIME、hash、错误 | 本地受限、受控网络、内存测试 |
| Yield scheduler | 给 `LayoutRun.step` 分配预算并响应取消 | 交互式 8–12ms、导出批量、确定性测试 |
| Output target | 消费 FragmentPlan，不参与断点决策 | 虚拟化预览、全量 PDF |
| Extension host | 校验输入 Patch、派发只读事件、隔离耗时/异常 | 内置扩展、受限用户扩展、测试记录器 |

Chrome 几何不抽象成假的 `GeometryProvider`：浏览器布局是不可替代的真实依赖，正确性测试使用固定版本真实 Chrome。时间预算、策略和阈值是普通不可变值，不为它们创建浅 interface。

Effect Layer 只装配服务端 seam：Chrome pool、resource resolver、并发、timeout、日志。浏览器内分页模块使用显式参数，避免容器查找和逐节点 Effect 调度。

## 5. 扩展模型

扩展能力不等于允许修改分页中的 live DOM。扩展 interface 只提供两个稳定方向：

1. `transform(snapshot) -> Patch[]`：分页前声明式修改输入；Patch 经过 schema、冲突和资源策略校验。
2. `observe(event)`：读取 `Decision`、`PageSummary`、warning、progress 等冻结快照，不返回布局副作用。

扩展声明 interface 版本、能力、顺序和时间预算。异常只停用扩展并产生诊断；核心状态不可被扩展持有或修改。只有出现两个真实布局策略时才增加内部 adapter，避免照抄上游大量 hook 名称形成浅模块。

新增脚注、page float、表格 continuation 的方式是向 `PageState`/`FragmentPlan` 增加受版本控制的语义，并在 Pagination Module 内注册格式化上下文处理器；外部 `begin/step/invalidate` interface 保持不变。

## 6. 分页状态机

每个 step 遵循固定阶段：

1. 从 checkpoint 恢复只读状态，收集本批次需要的 source/style/geometry；
2. 集中执行 DOM reads，生成候选 break opportunities；
3. 纯计算选择 forced/avoid/line/table/float/footnote 决策；
4. 批量执行 DOM writes，只物化最终候选；
5. 校验视觉边界、阅读顺序和 progress invariant；
6. 提交 FragmentPlan/PageState，或返回带 source ref 的结构化错误。

全局交叉引用采用“基础分页 → 目标索引 → 有界重排”；只有生成内容宽度改变时才从最早受影响 checkpoint 继续。脚注/浮动体在页内有界求解，达到迭代上限后明确降级或失败，禁止无界回流。

当前可执行内核已把列表与脚注 flow 接入同一提交边界，而没有扩大公开 interface：

- `PageWriter` 只在候选成功后提交祖先容器状态；新页重建 `ol` 时根据直接 `li`、`start`、`reversed` 和 `value` 计算片段起始 ordinal，已提交父 `li` 的 continuation 隐藏重复 marker；
- `FootnoteRegistry` 在 snapshot 前把 GCPM `float: footnote` 或 DPUB-ARIA 配对转成稳定 call/body 关系，隐藏发现、编号、policy owner 和行引用位置；
- `footnote-flow` 保存脚注 grapheme cursor，每个正文候选拥有私有 stage；失败会完整回滚，提交才发布 started 集合和 continuation 队列，新页按文档顺序恢复 cursor；
- 页面内容区由正文 fragmentainer 与脚注区组成，`fits` 同时校验正文、脚注 `max-height` 和整页 scroll bounds。`line` 使用源行盒寻找引用行首，`block` 在最近块 seam 上移动；不可切的表格/图片脚注明确降级为原子对象。

## 7. 性能设计

第一轮实现已移除“每个候选扫描整页后代”，把 transform 检查限制到预索引标记；大容器不再先深克隆，文本二分和表格行组均可在 `LayoutRun` 间恢复，表格只挂载一个增长中的试排片段。完成页在布局时序列化为计划字符串，精确导出最后一次物化，避免同时持有 source、试排页和全量输出三份 DOM。剩余深克隆候选和 500 页最终物化仍会产生 GC 长任务，50ms 门禁尚未通过，不能视为目标架构完成。

目标实现遵守以下不变量：

- snapshot 阶段只做一次 O(N) source/style/ref 索引；computed style 和固有尺寸按 epoch 缓存；
- 先计划后物化：候选失败不克隆完整子树，最终 fragment 每次只 materialize 一次；
- 不允许“每个节点/行候选遍历整页或整棵文档”；视觉边界随 fragment 增量维护；
- DOM read 与 write 分阶段；一次 write 后的强制布局只服务一批候选；
- 文本先按 grapheme 和浏览器 line rect 建 break index，再在 break index 上搜索，不按字符反复克隆 Range；
- 表格先建 O(rows × logicalColumns) 网格，缓存行组高度，使用前缀和/有界搜索装页；rowspan continuation 单独建模；
- 预览 DOM 只保留可见页面与 overscan；checkpoint/plan 可保留，离屏 page DOM 必须释放；
- 增量失效键包含 source revision、style/font/resource epoch 和 page geometry；从最早受影响 checkpoint 重排；
- 每页/每批检查取消与预算；预览 slice 默认 8–12ms，导出可使用更大批次但仍可取消。

预期复杂度：普通流接近 O(N + P)，表格 O(R×C + P log R)，文本 O(G + P log B)；其中 N 为节点数、P 为页数、R/C 为逻辑表格行列、G/B 为 grapheme/break 数。任何功能若引入按页扫描全源或候选间重复全树 materialization，必须先提交基准证明或重设算法。

## 8. 性能发布门槛

“保证快”必须由可失败的门禁兑现，而不是架构描述。基准固定目标硬件、Chrome 版本、字体和资源，文本/表格/图片/混合语料覆盖 10/100/500 页；冷热各 10 次，记录首个可用页、精确全量、尾部增量、P50/P95、long task、峰值 RSS、DOM nodes、forced-layout batches 和失败率。

第一轮实现前先记录原型基线并批准绝对 SLO；此后发布必须同时满足：

- correctness fixtures 与 PDF 文本/链接/截图全部通过；
- 500 页无挂起、无无界回流、无内容丢重；
- P95 时间、峰值内存和 DOM nodes 相对已批准基线不得回退超过 10%；
- 交互预览没有超过 50ms 的 JS long task，调度 slice 超预算会被记录；
- 500 页预览仅物化 viewport + overscan，精确导出才允许 O(P) page DOM；
- 未达到绝对 SLO 时不得用“功能正确”替代性能验收，也不得宣称已保证性能。

绝对 SLO 与基准机必须作为版本化数据提交，而不是硬编码在说明文字中；换 Chrome、字体或资源策略需要建立新基线并保留旧结果对比。

## 9. Effect 的适用边界

Effect 负责请求 Schema、Layer/Scope、Chrome pool、Semaphore、资源获取、timeout/cancel、typed error 和 tracing。它把取消信号传进 `prepare`、scheduler 和 PDF adapter，但不包裹每次 DOM 几何读写。

分页热路径是可暂停的普通 JavaScript 状态机：每次 `step` 同步推进有限工作，由 scheduler 决定何时再次调用。这样既保留浏览器调试和低调度开销，也能在页面/批次之间取消、让出主线程并上报进度。

## 10. 实施顺序

1. 先加测量计数器和 10/100/500 页基准，确认原型的超线性曲线；不同时加功能。
2. 引入 Snapshot、FlowCursor、PageState、FragmentPlan，并让现有 block/text/table 通过一个 Pagination Module interface；行为保持不变。
3. 去掉整树 clone-to-test 和整页视觉重扫，实施读写批处理与增量 bounds；以基准证明改善。
4. 先替换 line-break 和 table grid 两个热点，再实现完整 `@page` 状态。
5. 在稳定 state/checkpoint 上增加 running/counter/cross-ref、footnote/float、增量预览和新输入 adapter。

每一步单独测试、评审和回滚；重构、行为变化、基准调整和依赖变化不混在同一变更中。提交仍需用户明确同意。
