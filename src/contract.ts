import { Effect, Either, ParseResult, Schema } from "effect"
import { PageweftError } from "./errors.js"
import { oversizeModes, paperFormats } from "./render-model.js"
import { NumberingSchema, PageSectionSchema, PageTemplateSchema } from "./page-numbering.js"
export { exampleRequest, paginationCapabilities } from "./studio-data.js"

const Html = Schema.String.pipe(Schema.minLength(1, { message: () => "HTML 不能为空" }))

const Margin = Schema.Number.pipe(
  Schema.between(0, 50, { message: () => "页边距必须在 0–50 mm 之间" })
)

const outlineFields = {
  selector: Schema.optionalWith(Schema.String.pipe(Schema.minLength(1)), { exact: true }),
  titleAttribute: Schema.optionalWith(Schema.String.pipe(Schema.minLength(1)), { exact: true }),
  levelAttribute: Schema.optionalWith(Schema.String.pipe(Schema.minLength(1)), { exact: true })
}
const TocOptionsSchema = Schema.Struct({
  ...outlineFields,
  title: Schema.optionalWith(Schema.String, { exact: true }),
  container: Schema.optionalWith(Schema.String.pipe(Schema.minLength(1)), { exact: true }),
  maxPasses: Schema.optionalWith(Schema.Number.pipe(Schema.int(), Schema.between(1, 20)), { exact: true })
})

export const RenderRequestSchema = Schema.Struct({
  html: Html,
  css: Schema.String,
  format: Schema.Literal(...paperFormats),
  landscape: Schema.Boolean,
  printBackground: Schema.Boolean,
  marginMm: Margin,
  oversizeMode: Schema.Literal(...oversizeModes),
  minScale: Schema.optionalWith(Schema.Number.pipe(Schema.positive(), Schema.lessThanOrEqualTo(1)), { exact: true }),
  resourceMode: Schema.optionalWith(Schema.Literal("warn", "error"), { exact: true }),
  toc: Schema.optionalWith(Schema.Union(Schema.Boolean, TocOptionsSchema), { exact: true }),
  outline: Schema.optionalWith(Schema.Union(Schema.Boolean, Schema.Struct(outlineFields)), { exact: true }),
  pageTemplate: Schema.optionalWith(PageTemplateSchema, { exact: true }),
  numbering: Schema.optionalWith(NumberingSchema, { exact: true }),
  sections: Schema.optionalWith(Schema.Array(PageSectionSchema), { exact: true }),
  annotations: Schema.optionalWith(Schema.Struct({
    layout: Schema.optionalWith(Schema.Literal("flex", "padding"), { exact: true }),
    widthMm: Schema.optionalWith(Schema.Number.pipe(Schema.finite(), Schema.positive()), { exact: true }),
    gapMm: Schema.optionalWith(Schema.Number.pipe(Schema.finite(), Schema.nonNegative()), { exact: true }),
    noteGapMm: Schema.optionalWith(Schema.Number.pipe(Schema.finite(), Schema.nonNegative()), { exact: true }),
    reserveEmptyColumn: Schema.optionalWith(Schema.Boolean, { exact: true }),
    excludeEmptyColumnClassName: Schema.optionalWith(Schema.String.pipe(Schema.pattern(/^[^\t\n\f\r ]+$/)), { exact: true }),
    className: Schema.optionalWith(Schema.String, { exact: true })
  }), { exact: true })
})

export type RenderRequest = typeof RenderRequestSchema.Type
export type RenderInput = Pick<RenderRequest, "html"> & Partial<Omit<RenderRequest, "html">>

export const renderDefaults = Object.freeze({
  css: "", format: "A4", landscape: false, printBackground: true, marginMm: 14, oversizeMode: "scale"
} as const)

export const paperSizeMm = {
  A4: [210, 297],
  A5: [148, 210],
  Letter: [215.9, 279.4],
  Legal: [215.9, 355.6]
} as const

export type InputIssue = Readonly<{ path: ReadonlyArray<string | number>; message: string }>
export class InputError extends PageweftError {
  readonly _tag = "InputError"
  readonly issues: ReadonlyArray<InputIssue>
  constructor(input: { message: string; issues?: ReadonlyArray<InputIssue> }) {
    super("INPUT_INVALID", "input", input.message)
    this.name = "InputError"
    this.issues = input.issues ?? []
  }
}

export const inputErrorFromParse = (error: ParseResult.ParseError): InputError => new InputError({
  message: error.message,
  issues: ParseResult.ArrayFormatter.formatErrorSync(error).map(({ path, message }) => ({
    path: path.map((part) => typeof part === "number" ? part : String(part)), message
  }))
})

export const decodeRenderRequest = (input: unknown) =>
  Schema.decodeUnknown(RenderRequestSchema, { onExcessProperty: "error" })(input).pipe(
    Effect.mapError(inputErrorFromParse)
  )

/** Promise and browser callers receive the input error itself, not a FiberFailure. */
export const parseRenderRequest = (input: unknown): RenderRequest => {
  const result = Schema.decodeUnknownEither(RenderRequestSchema, { onExcessProperty: "error" })(input)
  if (Either.isLeft(result)) throw inputErrorFromParse(result.left)
  return result.right
}

export const normalizeRenderRequest = (input: unknown): RenderRequest => {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new InputError({ message: "渲染请求必须是对象" })
  }
  return parseRenderRequest({ ...renderDefaults, ...input })
}
