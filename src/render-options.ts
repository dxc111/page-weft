import { Either, Schema } from "effect"
import { InputError, inputErrorFromParse } from "./contract.js"
import type { FailurePolicy } from "./browser/failure-policy.js"
import { isPaginationExtension, type PaginationExtension } from "./browser/pagination/extensions.js"
import type { RenderEventHandler } from "./render-events.js"

const timeout = Schema.Number.pipe(Schema.int(), Schema.between(1, 2_147_483_647))
const optional = <S extends Schema.Schema.Any>(schema: S) => Schema.optionalWith(schema, { exact: true })
const fields = {
  onEvent: optional(Schema.declare<RenderEventHandler>((value): value is RenderEventHandler => typeof value === "function")),
  baseUrl: optional(Schema.String.pipe(Schema.filter((value) => {
    try { return !["javascript:", "data:", "blob:"].includes(new URL(value).protocol) }
    catch { return false }
  }, { message: () => "baseUrl 必须是可访问资源的绝对 URL" }))),
  timeoutMs: optional(Schema.Number.pipe(Schema.int(), Schema.between(0, 2_147_483_647))),
  signal: optional(Schema.declare<AbortSignal>((value): value is AbortSignal => value !== null && typeof value === "object" &&
    "aborted" in value && typeof value.aborted === "boolean" &&
    "addEventListener" in value && typeof value.addEventListener === "function" &&
    "removeEventListener" in value && typeof value.removeEventListener === "function")),
  scripts: optional(Schema.Struct({
    enabled: optional(Schema.Boolean), ready: optional(Schema.Literal("load", "signal")),
    nonce: optional(Schema.String.pipe(Schema.minLength(1))),
    viewport: optional(Schema.Struct({
      width: Schema.Number.pipe(Schema.int(), Schema.between(1, Number.MAX_SAFE_INTEGER)),
      height: Schema.Number.pipe(Schema.int(), Schema.between(1, Number.MAX_SAFE_INTEGER))
    })),
    timeoutMs: optional(Schema.Number.pipe(Schema.int(), Schema.between(1, 120_000)))
  })),
  failurePolicy: optional(Schema.declare<FailurePolicy>((value): value is FailurePolicy => typeof value === "function")),
  failurePolicyTimeoutMs: optional(timeout)
}
const renderOptions = Schema.Struct({ ...fields,
  extensions: optional(Schema.Array(Schema.declare<PaginationExtension>(isPaginationExtension)))
})
const headlessOptions = Schema.Struct({ ...fields,
  executablePath: optional(Schema.String), baseDirectory: optional(Schema.String),
  allowRemoteResources: optional(Schema.Boolean)
})
export type RenderOptions = typeof renderOptions.Type
export type HeadlessPdfOptions = typeof headlessOptions.Type

const parse = <A>(schema: Schema.Schema<A>, input: unknown): A => {
  const result = Schema.decodeUnknownEither(schema, { onExcessProperty: "error" })(input)
  if (Either.isLeft(result)) throw inputErrorFromParse(result.left)
  return result.right
}
export const parseRenderOptions = (input: unknown): RenderOptions => parse(renderOptions, input)
export const parseHeadlessOptions = (input: unknown): HeadlessPdfOptions => {
  const options = parse(headlessOptions, input)
  if (options.baseUrl && options.baseDirectory) throw new InputError({ message: "baseUrl 与 baseDirectory 只能指定一个" })
  return options
}

export type LegacyRenderOptions = Pick<RenderOptions, "scripts" | "failurePolicy" | "failurePolicyTimeoutMs">
export const resolveRenderOptions = (legacy: LegacyRenderOptions, options: RenderOptions): RenderOptions => {
  const selected = parseRenderOptions(options)
  for (const key of ["scripts", "failurePolicy", "failurePolicyTimeoutMs"] as const) {
    if (legacy[key] !== undefined && selected[key] !== undefined) {
      throw new InputError({ message: `${key} 不能同时出现在请求与运行选项中`, issues: [{ path: [key], message: "重复指定" }] })
    }
  }
  return parseRenderOptions({ ...legacy, ...selected })
}
