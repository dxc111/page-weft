// Headless Chrome render entry; bundled to dist/public/render.js.
import type { RenderRequest } from "../contract.js"
import { paginate } from "./pagination/toc-pagination.js"

type PaginationReport = Awaited<ReturnType<typeof paginate>>
const browserGlobal = globalThis as typeof globalThis & {
  renderForPdf: (request: RenderRequest) => Promise<PaginationReport>
  __H2P_REPORT__?: PaginationReport
}

browserGlobal.renderForPdf = async (request) => {
  const report = await paginate(request)
  browserGlobal.__H2P_REPORT__ = report
  return report
}
