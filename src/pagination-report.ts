import { Either, Schema } from "effect"
import { PageweftError } from "./errors.js"
import type { TocEntry } from "./toc.js"
import { PageLabelSchema } from "./page-numbering.js"

const number = Schema.Number.pipe(Schema.finite())
const count = number.pipe(Schema.int(), Schema.nonNegative())
const margins = Schema.Struct({ top: number, right: number, bottom: number, left: number })
const pageLayout = Schema.Struct({ page: count, name: Schema.String, width: number, height: number, margins })
export type PageLayout = typeof pageLayout.Type
const geometry = Schema.Struct({ width: number, height: number, margins, firstPageMargins: Schema.optional(margins),
  pages: Schema.optional(Schema.Array(pageLayout)) })
export type PageGeometry = typeof geometry.Type

const performance = Schema.Struct({
  prepareMs: number, layoutMs: number, materializeMs: number, totalMs: number,
  operations: count, yields: count, maxBatchMs: number, maxOperationMs: number,
  maxOperationKind: Schema.String, fitChecks: count, geometryReads: count,
  deepVisualScans: count, materializedFragments: count, pagesCreated: count, maxPageNodes: count
})
export type PaginationPerformance = typeof performance.Type

const decision = Schema.Struct({
  code: Schema.String, sourceRef: Schema.String, page: Schema.NullOr(count), decision: Schema.String
})
export type PaginationDecision = typeof decision.Type & Readonly<Record<string, unknown>>

const failure = Schema.Struct({
  code: Schema.Literal("SCRIPT_ERROR", "SCRIPT_REJECTION", "SCRIPT_TIMEOUT", "RESOURCE_ERROR"),
  phase: Schema.Literal("script", "resource"), message: Schema.String,
  sourceRef: Schema.optional(Schema.String),
  node: Schema.optional(Schema.Struct({ tagName: Schema.String, html: Schema.String })),
  action: Schema.Literal("abort", "continue", "keep", "skip", "replace")
})
export const tocEntrySchema: Schema.Schema<TocEntry> = Schema.suspend(() => Schema.Struct({
  id: Schema.String, title: Schema.String, level: count, page: count, pageLabel: Schema.String,
  children: Schema.Array(tocEntrySchema)
}))

const diagnostics = Schema.Struct({
  sourceHeight: number, pageGeometry: geometry, pageHeight: number, firstPageSide: Schema.Literal("right"),
  blankPageCount: count, blankPages: Schema.Array(count),
  pageOverflow: Schema.Struct({
    count, maxPixels: number, pages: Schema.Array(Schema.Struct({ page: count, pixels: number }))
  }),
  visualOverflow: Schema.optional(Schema.Struct({
    count, items: Schema.Array(Schema.Struct({ page: count, sourceRef: Schema.String,
      left: number, right: number, top: number, bottom: number }))
  })),
  lists: Schema.Struct({
    continuationCount: count,
    continuations: Schema.Array(Schema.Struct({ page: count, sourceRef: Schema.String })),
    orderedFragmentStarts: Schema.Array(Schema.Struct({ page: count, start: number }))
  }),
  footnotes: Schema.Struct({
    defined: count, placed: count, continuationCount: count,
    areaStyle: Schema.NullOr(Schema.Struct({ maxHeight: Schema.String, borderTopWidth: Schema.String, borderTopStyle: Schema.String })),
    calls: Schema.Array(Schema.Struct({
      page: count, id: Schema.optional(Schema.String), policy: Schema.optional(Schema.String)
    })),
    pages: Schema.Array(Schema.Struct({
      page: count, id: Schema.optional(Schema.String), number,
      display: Schema.optional(Schema.String), fragment: Schema.optional(Schema.String)
    }))
  }),
  annotations: Schema.optional(Schema.Struct({
    defined: count, placed: count, continuationCount: count,
    pages: Schema.Array(Schema.Struct({
      page: count, id: Schema.String, anchorPage: count, anchorY: number,
      top: number, height: number, fragment: Schema.String
    }))
  })),
  warningCount: count, decisionCount: count, decisions: Schema.Array(decision), performance,
  preparation: Schema.optional(Schema.Struct({ failures: Schema.Array(failure) })),
  browser: Schema.optional(Schema.Struct({
    version: Schema.String, performance: Schema.Record({ key: Schema.String, value: Schema.UndefinedOr(number) })
  }))
})

const report = Schema.Struct({
  pageCount: count, warnings: Schema.Array(Schema.String), diagnostics,
  toc: Schema.optional(Schema.Struct({ entries: Schema.Array(tocEntrySchema), passes: count })),
  outline: Schema.optional(Schema.Array(tocEntrySchema)),
  pageLabels: Schema.optional(Schema.Array(PageLabelSchema))
})
export type PaginationReport = typeof report.Type
export type PaginationDiagnostics = typeof diagnostics.Type

/** Validate the runtime seam; never turn a corrupt response into a successful empty report. */
export const parsePaginationReport = (input: unknown): PaginationReport => {
  const result = Schema.decodeUnknownEither(report, { onExcessProperty: "preserve" })(input)
  if (Either.isLeft(result)) throw new PageweftError("REPORT_INVALID", "protocol", result.left.message)
  return result.right
}
