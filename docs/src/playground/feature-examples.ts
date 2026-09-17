import type { PlaygroundExample } from "./examples.js"
import manual from "./samples/event-manual.html?raw"
import ledger from "./samples/acceptance-ledger.html?raw"
import notes from "./samples/publishing-notes.html?raw"
import binding from "./samples/binding.html?raw"
import wayfinding from "./samples/wayfinding.html?raw"
import form from "./samples/handover-form.html?raw"
import handbook from "./samples/release-handbook.html?raw"
import weekly from "./samples/weekly-report.html?raw"
import fallback from "./samples/resource-fallback.html?raw"
import reviewComments from "./samples/review-comments.html?raw"

export const featureExamples: readonly PlaygroundExample[] = [
  {
    id: "annotations", title: "书稿校读记录", category: "阅读与出版", summary: "右侧批注 · 正文对齐 · 页底脚注共存",
    features: ["批注", "右栏", "定位对齐", "碰撞避让", "长文", "无批注页", "脚注共存", "annotations"],
    description: "原创长篇随笔，批注分散在开头、中段和结尾，穿插连续无批注页。同一段的两条批注自动避让；无批注页恢复全宽，来源脚注独立排在页底。",
    request: { source: reviewComments, format: "A5", marginMm: 15,
      pageTemplate: { footer: '<span>给街角留一盏灯 · <span data-pageweft-page></span> / <span data-pageweft-pages></span></span>' },
      annotations: { widthMm: 30, gapMm: 6, noteGapMm: 3, reserveEmptyColumn: false, className: "review-notes" }, css: `
body { font: 14px/1.8 "Songti SC", serif; color: #243c3d; }
h1 { font-size: 27px; line-height: 1.4; } h2 { font-size: 18px; break-after: avoid; }
.section-opening { break-inside: avoid; }
.eyebrow { font: 10px/1.5 system-ui, sans-serif; color: #687b77; }
p { margin: 0 0 14px; orphans: 2; widows: 2; }
[data-pageweft-annotation-ref] { text-decoration: underline; text-decoration-color: #a3b5a6; text-underline-offset: 3px; }
.review-notes { font: 10px/1.6 system-ui, sans-serif; color: #52665d; }
.review-comment { border-left: 1px solid #a3b5a6; padding-left: 7px; }
.review-comment p { margin: 4px 0 0; }
[role="doc-footnote"] { font: 10px/1.6 system-ui, sans-serif; }
@page { @footnote { border-top: 1px solid #a3b5a6; padding-top: 8px; } }` }
  },
  {
    id: "lists", title: "街区工作坊执行手册", category: "业务文档", summary: "多级列表 · 长步骤 · 跳号与倒序",
    features: ["复杂列表", "ol", "ul", "start", "reversed", "value", "break-inside", "勾选清单"],
    description: "从交接到收场的完整活动方案。检查长步骤跨页、嵌套列表层级与编号；第 10 项跳过未执行环节，收场清单倒序计数。",
    request: { source: manual, format: "A5", marginMm: 16, oversizeMode: "error", css: `
.event-manual { font-size: 13px; line-height: 1.85; }
.event-manual h1 { font-size: 30px; }
h2, h3 { break-after: avoid; }
ol, ul { padding-left: 1.7em; }
li { margin: 8px 0; } li::marker { color: #397d6e; font-weight: 600; }
li p { margin: 10px 0; }
.checklist { list-style: none; padding-left: 0; }` }
  },
  {
    id: "ledger", title: "阅读区交付验收台账", category: "业务文档", summary: "多层表头 · 合并单元格 · 嵌套表格",
    features: ["复杂表格", "rowspan", "rowspan=0", "colspan", "tbody", "thead", "tfoot", "caption", "嵌套表格"],
    description: "按批次记录家具、照明和物料，包含跨行分组与套内明细。续页重复两层表头，表尾只出现一次；数量按单位保留，不错误相加。",
    request: { source: ledger, format: "A5", marginMm: 15, oversizeMode: "error", css: `
h1 { font-size: 29px; } h2 { break-after: avoid; }
table { table-layout: fixed; line-height: 1.7; }
caption { text-align: left; font-weight: 600; margin: 12px 0; }
th, td { vertical-align: top; padding: 8px 6px; overflow-wrap: anywhere; }
td p { margin: 0 0 8px; } td ul { padding-left: 1.3em; }
tbody th { background: #f1f5ef; } .kit { font-size: 11px; }
.kit caption { font-size: 11px; font-weight: 400; } .kit th, .kit td { padding: 4px; }
tfoot { font-size: 10px; color: #687b77; }` }
  },
  {
    id: "long-notes", title: "可核对的长文发布", category: "阅读与出版", summary: "长脚注续排 · DPUB · 注释策略",
    features: ["脚注续排", "脚注分隔线", "DPUB", "doc-noteref", "doc-footnote", "footnote-display", "footnote-policy"],
    description: "有来源的原创技术随笔。短注释行内合排，长工作记录跨页续排；保留分隔线、线下间距、续注提示和正文链接。",
    request: { source: notes, format: "A5", marginMm: 18, oversizeMode: "error", css: `
body { font-size: 13px; line-height: 1.85; }
h1 { font-size: 30px; } h2 { break-after: avoid; }
@page { @footnote { max-height: 24%; border-top: 1px solid #92a99b; padding-top: 10px; margin-top: 14px; } }
.note, .long-note { font-size: 10px; line-height: 1.65; }
.long-note { footnote-policy: auto; --pageweft-footnote-continuation: "接上页："; }
.long-note p { margin: 0 0 8px; }
.inline-note { footnote-display: inline; footnote-policy: line; }
.block-note { footnote-display: block; footnote-policy: block; }
.compact-note { footnote-display: compact; }` }
  },
  {
    id: "binding", title: "街角小书：三篇短文", category: "阅读与出版", summary: "满版封面 · 右页开章 · 中文页码",
    features: ["装订", "空白页", ":blank", "recto", "right", "满版", "中文页码", "镜像边距", "分节页眉"],
    description: "完整原创短篇集：满版封面、版权说明、三篇短文。章节从右页开始，必要时插入装订空白；正文中文编号，页脚显示本节进度。",
    request: { source: binding, format: "A5", marginMm: 18, numbering: false,
      outline: { selector: '.opening h1' },
      sections: [{ from: '#book-imprint', numbering: false, pageTemplate: { footer: '' } },
        { from: '#street-chapter', numbering: { start: 1, style: 'cjk-ideographic' }, pageTemplate: { header: '街角小书 · 清晨的门' } },
        { from: '#rain-chapter', pageTemplate: { header: '街角小书 · 雨后的路线' } },
        { from: '#light-chapter', pageTemplate: { header: '街角小书 · 最后一盏灯' } }],
      pageTemplate: { firstPage: { footer: '' }, footer: '<span data-pageweft-page></span><span>本节 <span data-pageweft-section-page></span> / <span data-pageweft-section-pages></span></span>' }, css: `
@page { size: A5; } @page :left { margin: 20mm 22mm 20mm 16mm; }
@page :right { margin: 20mm 16mm 20mm 22mm; }
@page jacket { margin: 0; background: #e4ecdd; }
@page :blank { @bottom-center { content: none; } }
.jacket { page: jacket; padding: 40mm 18mm 20mm; }
.jacket h1 { font-size: 44px; line-height: 1.5; } .colophon { margin-top: 40px; }
.imprint { break-before: page; font-size: 12px; padding-top: 35px; }
.opening { break-before: right; font-family: "Songti SC", serif; font-size: 15px; line-height: 2; }
.opening h1 { font-size: 26px; } .opening p { text-indent: 2em; }
[data-pageweft-footer] { justify-content: space-between; }
.h2p-page-blank [data-pageweft-header], .h2p-page-blank [data-pageweft-footer] { display: none; }` }
  },
  {
    id: "graphics", title: "书店场地交接图册", category: "排版与接入", summary: "SVG 图纸 · 超宽缩放 · 图文保持",
    features: ["SVG", "图片", "lazy", "固有尺寸", "缩放", "minScale", "overflow", "error", "transform", "Grid", "break-inside"],
    description: "内置矢量平面图与标识样稿。超宽图纸受最低缩放比例约束；可在页面设置中切换“报错”或“保留溢出”，对比诊断结果。",
    request: { source: wayfinding, format: "A4", landscape: true, marginMm: 18, oversizeMode: "scale", minScale: 0.75, resourceMode: "error", css: `
body { font-size: 13px; } h2 { break-after: avoid; }
figure { margin: 20px 0; break-inside: avoid; } figcaption { font-size: 11px; color: #687b77; padding-top: 10px; }
.floor-plan { width: 1080px; } .floor-plan svg { max-width: none; display: block; }
.layout-cards { display: grid; grid-template-columns: repeat(3, 1fr); gap: 18px; break-inside: avoid; }
.layout-guidance { break-inside: avoid; }
.layout-cards section { padding: 14px; background: #eaf2ee; } h3 { margin: 0; }
.sign-sample { padding: 16px; } .sign-sample svg { display: block; transform: rotate(-2deg); transform-origin: center; }
.archive-mark { width: 60px; height: auto; vertical-align: middle; margin-right: 12px; }` }
  },
  {
    id: "form", title: "设备借用交接单", category: "排版与接入", summary: "已填写表单 · DOM 属性快照",
    features: ["表单", "input", "textarea", "select", "checkbox", "radio", "Document", "语言属性"],
    description: "模拟宿主填写设备表单后导出，保留当前值、勾选和下拉选项。接入代码包含填写步骤；输入 HTML 中的旧默认值不会覆盖当前状态。",
    prepareSource: source => {
      const field = (name: string) => source.querySelector<HTMLInputElement>(`[name="${name}"]`)!
      field('event').value = '一条街的阅读地图'; field('team').value = '周末活动组'; field('date').value = '2026-06-05'
      source.querySelector<HTMLSelectElement>('[name="room"]')!.value = 'workshop'
      field('returned').checked = true; field('accessories').checked = true; field('repair').checked = false
      source.querySelector<HTMLInputElement>('[name="condition"][value="ok"]')!.checked = true
      source.querySelector<HTMLTextAreaElement>('[name="notes"]')!.value = '录音笔、话筒及计时器均已归还。\n线缆分别收入标记袋；收纳袋放回设备柜第二层。'
    },
    request: { source: form, format: "Letter", marginMm: 20, css: `
body { font-size: 12px; line-height: 1.6; } h1 { font-size: 28px; margin: 12px 0; } header { margin-bottom: 16px; }
fieldset { border: 1px solid #ccdcd5; margin: 12px 0; padding: 8px 12px; break-inside: avoid; }
legend { font-weight: 600; padding: 0 8px; } label { display: flex; align-items: center; gap: 12px; margin: 6px 0; }
input, select, textarea { font: inherit; color: inherit; background: #f6f9f7; border: 1px solid #ccdcd5; border-radius: 3px; padding: 4px; }
input:not([type=checkbox]):not([type=radio]), select, textarea { flex: 1; min-width: 0; }
input[type=checkbox], input[type=radio] { accent-color: #27806c; } .checks { display: flex; gap: 18px; flex-wrap: wrap; }
textarea { resize: none; } caption { text-align: left; margin-bottom: 8px; } th, td { padding: 6px 8px; } .source { margin-top: 14px; padding-top: 10px; }` }
  },
  {
    id: "handbook", title: "阅读资料发布手册", category: "排版与接入", summary: "作者目录 · 独立书签 · 打印样式",
    features: ["自定义目录", "多层书签", "print", "代码块", "Unicode", "box-decoration-break", "打印媒体"],
    description: "文件组织、核对与归档的完整手册。作者目录与 PDF 书签分别定义；打印时隐藏工具栏，保留代码、字符及跨页提示框装饰。",
    request: { source: handbook, format: "A5", marginMm: 18, toc: { selector: 'h2[id]' },
      outline: { selector: '[data-bookmark]', titleAttribute: 'data-bookmark', levelAttribute: 'data-level' }, css: `
body { font-size: 13px; } h1 { font-size: 29px; } h2, h3 { break-after: avoid; }
.web-tools { padding: 10px; background: #fcefc3; } @media print { .web-tools { display: none; } a { color: #243c3d; } }
.new-sheet { break-before: page; } pre { font: 11px/1.7 monospace; white-space: pre-wrap; overflow-wrap: anywhere; padding: 12px; background: #f0f5f2; }
.editorial-box { border: 1px solid #92a99b; padding: 12px; box-decoration-break: clone; }
.manual-toc a { display: flex; gap: 12px; } .manual-toc [data-pageweft-page-number] { margin-left: auto; }` }
  },
  {
    id: "dynamic", title: "书店活动周报", category: "排版与接入", summary: "脚本计算 · Canvas · 就绪信号",
    features: ["scripts", "ready: signal", "异步", "Canvas", "超时", "输入校验"],
    description: "修改表格数字后重新生成，脚本校验数据、计算到场率并绘图，再发出就绪信号。支持代码导出；异常时保留上一次成功预览。",
    options: { scripts: { enabled: true, ready: 'signal', timeoutMs: 5000 } },
    request: { source: weekly, marginMm: 20, resourceMode: "error", css: `
h2 { break-after: avoid; } figure { margin: 20px 0; break-inside: avoid; }
canvas, img[data-pageweft-canvas] { width: 100% !important; height: auto !important; }
figcaption { font-size: 11px; color: #687b77; } .summary-box { padding: 16px; background: #eaf2ee; }` }
  },
  {
    id: "fallback", title: "缺少照片的巡检记录", category: "排版与接入", summary: "资源失败 · 替代说明 · 跳过装饰",
    features: ["资源", "failurePolicy", "replace", "skip", "abort", "诊断", "离线"],
    description: "故意损坏两张内置图片：装饰徽标跳过，现场照片换成缺失说明。报告保留处理记录，内容与接入代码均可审查。",
    options: { scripts: { enabled: true }, failurePolicy: failure => {
      if (failure.code !== 'RESOURCE_ERROR' || !failure.sourceRef) return { action: 'abort' }
      if (failure.node?.html.includes('optional-logo')) return { action: 'skip' }
      if (failure.node?.html.includes('inspection-photo')) return { action: 'replace', fragment: {
        html: '<p class="photo-unavailable">照片附件不可读取。请补交活动桌背面的现场照片；当前文字记录不能代替图像证据。</p>',
        css: '.photo-unavailable { border: 1px dashed #a68462; padding: 20px; color: #715637; background: #fcf6ea; }'
      } }
      return { action: 'abort' }
    } },
    request: { source: fallback, marginMm: 22, resourceMode: "error", css: 'h2 { break-after: avoid; } figure { margin: 20px 0; } figcaption { font-size: 11px; color: #687b77; } .pending { font-weight: 600; }' }
  }
]
