// Headless Chrome render entry; bundled to dist/public/render.js.
import type { RenderRequest } from "../contract.js"
import { paginate } from "./pagination/toc-pagination.js"
import { applyPageTemplate } from "./page-template.js"
import { collectPrintMetadata, type PrintMetadataInput } from "./print-metadata.js"
import { RenderUpdates, type RenderUpdateSink } from "./render-updates.js"

type PaginationReport = Awaited<ReturnType<typeof paginate>>
const browserGlobal = globalThis as typeof globalThis & {
  renderForPdf: (request: RenderRequest, onUpdate?: RenderUpdateSink) => Promise<PaginationReport>
  __H2P_REPORT__?: PaginationReport
  collectPrintMetadata: (input: PrintMetadataInput) => ReturnType<typeof collectPrintMetadata>
}

browserGlobal.collectPrintMetadata = input => collectPrintMetadata(document, input)

browserGlobal.renderForPdf = async (request, onUpdate) => {
  const events = new RenderUpdates(onUpdate)
  try {
    const report = await applyPageTemplate(request, await paginate(request, { events }), events)
    browserGlobal.__H2P_REPORT__ = report
    return report
  } finally { await events.flush() }
}
