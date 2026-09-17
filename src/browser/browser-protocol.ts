import type { RenderRequest } from "../contract.js"
import type { PaginationReport } from "./pagination/paginator.js"

export const browserRuntimeKey = "__HTML2PDF_STUDIO_BROWSER_RUNTIME__"

export type BrowserRuntime = Readonly<{
  render: (request: RenderRequest, yieldControl?: () => Promise<void>) => Promise<PaginationReport>
}>

export type BrowserRuntimeWindow = Window & {
  [browserRuntimeKey]?: BrowserRuntime
}
