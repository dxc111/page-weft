import { Data, Effect, Schema } from "effect"
import { oversizeModes, paperFormats } from "./render-model.js"
export { exampleRequest, paginationCapabilities } from "./studio-data.js"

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

const TocOptionsSchema = Schema.Struct({
  selector: Schema.optionalWith(Schema.String.pipe(Schema.minLength(1)), { exact: true }),
  title: Schema.optionalWith(Schema.String, { exact: true }),
  container: Schema.optionalWith(Schema.String.pipe(Schema.minLength(1)), { exact: true }),
  maxPasses: Schema.optionalWith(Schema.Number.pipe(Schema.int(), Schema.between(1, 20)), { exact: true })
})

export const RenderRequestSchema = Schema.Struct({
  html: Html,
  css: Css,
  format: Schema.Literal(...paperFormats),
  landscape: Schema.Boolean,
  printBackground: Schema.Boolean,
  marginMm: Margin,
  oversizeMode: Schema.Literal(...oversizeModes),
  toc: Schema.optionalWith(Schema.Union(Schema.Boolean, TocOptionsSchema), { exact: true })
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

export const decodeRenderRequest = (input: unknown) =>
  Schema.decodeUnknown(RenderRequestSchema, { onExcessProperty: "error" })(input).pipe(
    Effect.mapError((error) => new InputError({ message: error.message }))
  )
