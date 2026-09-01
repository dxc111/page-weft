import { paginate } from "./pagination/paginator.js"

globalThis.renderForPdf = async (request) => {
  const report = await paginate(request)
  globalThis.__H2P_REPORT__ = report
  return report
}
