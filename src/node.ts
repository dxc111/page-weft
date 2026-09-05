export {
  RenderRequestSchema,
  decodeRenderRequest,
  exampleRequest,
  paginationCapabilities
} from "./contract.js"
export type { RenderRequest } from "./contract.js"
export { TocError } from "./toc.js"
export type { TocEntry, TocOptions, TocReport } from "./toc.js"
export { HeadlessRenderTimeoutError, renderPdf } from "./headless/render-pdf.js"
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
