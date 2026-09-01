import { Data, Effect, Schema } from "effect"

const Html = Schema.String.pipe(
  Schema.minLength(1, { message: () => "HTML 不能为空" }),
  Schema.maxLength(1_500_000, { message: () => "HTML 不能超过 1,500,000 字符" })
)

const Css = Schema.String.pipe(
  Schema.maxLength(500_000, { message: () => "CSS 不能超过 500,000 字符" })
)

const Margin = Schema.Number.pipe(
  Schema.between(0, 50, { message: () => "页边距必须在 0–50 mm 之间" })
)

export const RenderRequestSchema = Schema.Struct({
  html: Html,
  css: Css,
  format: Schema.Literal("A4", "Letter", "Legal"),
  landscape: Schema.Boolean,
  printBackground: Schema.Boolean,
  marginMm: Margin,
  oversizeMode: Schema.Literal("scale", "overflow")
})

export type RenderRequest = typeof RenderRequestSchema.Type

export const paperSizeMm = {
  A4: [210, 297],
  Letter: [215.9, 279.4],
  Legal: [215.9, 355.6]
} as const

export class InputError extends Data.TaggedError("InputError")<{
  readonly message: string
}> {}

export class RenderError extends Data.TaggedError("RenderError")<{
  readonly message: string
}> {}

export class RenderTimeoutError extends Data.TaggedError("RenderTimeoutError")<{
  readonly message: string
}> {}

export class BrowserStartupError extends Data.TaggedError("BrowserStartupError")<{
  readonly message: string
}> {}

export type AppError = InputError | RenderError | RenderTimeoutError | BrowserStartupError

export const decodeRenderRequest = (input: unknown) =>
  Schema.decodeUnknown(RenderRequestSchema, { onExcessProperty: "error" })(input).pipe(
    Effect.mapError((error) => new InputError({ message: error.message }))
  )

export const paginationCapabilities = [
  {
    id: "media",
    label: "Print Media",
    description: "测量与输出都在 print media 下进行"
  },
  {
    id: "geometry",
    label: "Visual Geometry",
    description: "用真实视觉边界处理 transform 缩放"
  },
  {
    id: "tables",
    label: "Table Fragmentation",
    description: "按行组分页并重复表头"
  },
  {
    id: "lists",
    label: "Nested Lists",
    description: "跨页延续嵌套列表、start/reversed/value 与项目标记"
  },
  {
    id: "footnotes",
    label: "Page Footnotes",
    description: "脚注联合试排、跨页延续，并支持 display/policy/@footnote"
  }
] as const

export const exampleRequest: RenderRequest = {
  html: `<article>
  <p class="eyebrow">HTML → PDF STUDIO</p>
  <h1>自研元素分页，不把版式变成截图</h1>
  <p class="lead">测量真实视觉边界，拆分文本与容器，并让表头在跨页后自动重复。</p>
  <p class="print-note">这一行由 <code>@media print</code> 改变样式，测量阶段会使用打印媒体。</p>
  <div class="scaled-card"><strong>Transform 元素</strong><br>这个区块本身带有 scale，分页器按视觉尺寸计算。</div>
  <h2>表格示例</h2>
  <table><thead><tr><th>项目</th><th>策略</th></tr></thead><tbody>
    <tr><td>普通块</td><td>整块放置，失败后换页重试</td></tr>
    <tr><td>长文本</td><td>二分定位最大可容纳字符并保留行内标记</td></tr>
    <tr><td>表格</td><td>按 rowspan 行组分页，重复 thead</td></tr>
    <tr><td>超高原子元素</td><td>按设置缩放或保留溢出并报告</td></tr>
  </tbody></table>
</article>`,
  css: `body { font: 16px/1.7 ui-serif, Georgia, serif; color: #172033; }
article { max-width: 42rem; margin: 0 auto; }
.eyebrow { color: #e4572e; font: 700 11px/1.2 ui-sans-serif; letter-spacing: .18em; }
h1 { font-size: 38px; line-height: 1.12; margin: 12px 0 20px; }
h2 { margin-top: 30px; break-after: avoid; }
.lead { color: #526078; font-size: 19px; }
.scaled-card { width: 118%; padding: 18px; background: #fff2ec; transform: scale(.82); transform-origin: top left; }
table { width: 100%; margin-top: 16px; border-collapse: collapse; }
th, td { padding: 9px 10px; border: 1px solid #cfd6e2; text-align: left; }
thead { background: #172033; color: white; }
@media print { .print-note { color: #b83c20; border-left: 3px solid currentColor; padding-left: 10px; } }`,
  format: "A4",
  landscape: false,
  printBackground: true,
  marginMm: 14,
  oversizeMode: "scale"
}
