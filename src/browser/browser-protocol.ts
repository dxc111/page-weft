import type { RenderRequest } from "../contract.js"
import type { PaginationReport } from "./pagination/paginator.js"
import type { PaginationExtension } from "./pagination/extensions.js"
import type { RenderUpdateSink } from "./render-updates.js"

export const browserRuntimeKey = "__HTML2PDF_STUDIO_BROWSER_RUNTIME__"

export type BrowserRuntime = Readonly<{
  render: (request: RenderRequest, yieldControl?: () => Promise<void>, extensions?: ReadonlyArray<PaginationExtension>, onUpdate?: RenderUpdateSink) => Promise<PaginationReport>
}>

export type BrowserRuntimeWindow = Window & {
  [browserRuntimeKey]?: BrowserRuntime
}
