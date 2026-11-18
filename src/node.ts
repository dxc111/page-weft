export {
  RenderRequestSchema,
  decodeRenderRequest,
  parseRenderRequest,
  InputError,
  exampleRequest,
  paginationCapabilities
} from "./contract.js"
export type { RenderRequest, RenderInput } from "./contract.js"
export type { RenderOptions } from "./render-options.js"
export type { RenderEvent, RenderEventHandler, RenderEventOptions, RenderIssue, RenderStage, RenderErrorInfo } from "./render-events.js"
export type { PrintDocument, PrintTarget } from "./print-document.js"
export type { PageNumbering, PageSection, PageLabel } from "./page-numbering.js"
export type { InputIssue } from "./contract.js"
export { PageweftError, RenderAbortedError, RenderTimeoutError } from "./errors.js"
export type { RenderErrorCode, RenderPhase } from "./errors.js"
export type { PaginationDiagnostics, PaginationPerformance, PaginationDecision, PageGeometry, PageLayout } from "./pagination-report.js"
export { TocError } from "./toc.js"
export type { TocEntry, TocOptions, TocReport, OutlineOptions } from "./toc.js"
export { HeadlessRenderTimeoutError, renderPdf } from "./headless/render-pdf.js"
export { completePdf } from "./headless/complete-pdf.js"
export type { PdfMetadata } from "./headless/complete-pdf.js"
export type {
  HeadlessPdfOptions,
  PaginationReport,
  RenderOutput
} from "./headless/render-pdf.js"
export type { FailureDecision, FailurePolicy, FailureRecord, FallbackFragment } from "./browser/failure-policy.js"
export type { PreparationFailure, ScriptExecutionOptions, StableSnapshot } from "./browser/source-preparation.js"
export { FailurePolicyError } from "./browser/failure-policy.js"
export { SourcePreparationError } from "./browser/source-preparation.js"
export {
  assertSupportedChromium,
  minimumChromiumMajor,
  UnsupportedBrowserError
} from "./browser-support.js"
