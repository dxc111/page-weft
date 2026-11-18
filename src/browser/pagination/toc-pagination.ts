import { DEFAULT_RENDER_TIMEOUT_MS } from "../../render-task.js"
import type { RenderRequest } from "../../contract.js"
import type { PageLabel } from "../../page-numbering.js"
import { flattenToc, TocError, type TocEntry } from "../../toc.js"
import { createExtensionHost } from "./extensions.js"
import { paginate as paginateOnce, type PaginationDependencies, type PaginationReport } from "./paginator.js"
import { fillTocPages, prepareToc, tocStyles } from "./toc-source.js"
import { warn } from "../render-updates.js"

const locateTargets = (entries: ReadonlyArray<TocEntry>): Map<string, number> => {
  const wanted = new Set(flattenToc(entries).map(({ id }) => id))
  const targets = new Map<string, number>()
  for (const page of document.querySelectorAll<HTMLElement>(".h2p-output > .h2p-page")) {
    for (const node of page.querySelectorAll<HTMLElement>("[id]")) {
      if (wanted.has(node.id) && !targets.has(node.id)) targets.set(node.id, Number(page.dataset.pageNumber))
    }
  }
  for (const id of wanted) {
    if (!targets.has(id)) throw new TocError("TOC_MISSING_TARGET", `分页后找不到目录目标：${id}`)
  }
  return targets
}

const resolveEntries = (entries: ReadonlyArray<TocEntry>, targets: ReadonlyMap<string, number>, labels?: ReadonlyArray<PageLabel>): TocEntry[] =>
  entries.map((item) => ({
    ...item,
    page: targets.get(item.id)!,
    pageLabel: labels?.[targets.get(item.id)! - 1]?.label ?? String(targets.get(item.id)!),
    children: resolveEntries(item.children, targets, labels)
  }))

export const paginate = async (
  request: RenderRequest,
  dependencies: PaginationDependencies = {}
): Promise<PaginationReport> => {
  if (!request.toc) {
    if (!request.outline) return paginateOnce(request, dependencies)
    let entries: ReadonlyArray<TocEntry> = []
    const report = await paginateOnce(request, { ...dependencies, prepareSource: (source, css) => {
      dependencies.prepareSource?.(source, css)
      entries = prepareToc(source, request.outline === true ? {} : request.outline || {}, false)
    } })
    return { ...report, outline: resolveEntries(entries, locateTargets(entries), report.pageLabels) }
  }
  const options = request.toc === true ? {} : request.toc
  const maxPasses = options.maxPasses ?? 8
  if (!Number.isInteger(maxPasses) || maxPasses < 1 || maxPasses > 20) {
    throw new TocError("TOC_INVALID_INPUT", "maxPasses 必须是 1–20 的整数")
  }
  const startedAt = performance.now()
  const maxLayoutMs = dependencies.limits?.maxLayoutMs ?? DEFAULT_RENDER_TIMEOUT_MS
  const maxOperations = dependencies.limits?.maxOperations ?? 1_000_000
  const observerWarnings: string[] = []
  const host = createExtensionHost(dependencies.extensions, (extension, error) => {
    warn(observerWarnings, dependencies.events, "EXTENSION_OBSERVER_FAILED", `扩展 ${extension.id} 的观察钩子失败：${String(error)}`)
  })
  const input = await host.transformInput({ html: request.html, css: request.css })
  let html = input.html
  let css = `${tocStyles}\n${input.css}`
  let entries: ReadonlyArray<TocEntry> | undefined
  let outline: ReadonlyArray<TocEntry> | undefined
  let targets = new Map<string, number>()
  let labels: ReadonlyArray<PageLabel> | undefined
  let previousSignature: string | undefined
  const seen = new Set<string>()
  let operations = 0
  const checkBudget = () => {
    if (performance.now() - startedAt >= maxLayoutMs || operations >= maxOperations) {
      throw new TocError("TOC_NOT_CONVERGED", "目录重排超过整个任务的时间或操作预算")
    }
  }
  for (let pass = 1; pass <= maxPasses; pass++) {
    checkBudget()
    if (dependencies.events) dependencies.events.pass = pass
    const report = await paginateOnce({ ...request, html, css }, {
      ...dependencies,
      limits: { ...dependencies.limits, maxLayoutMs: maxLayoutMs - (performance.now() - startedAt), maxOperations: maxOperations - operations },
      extensions: [{ id: "toc-observer", apiVersion: 1,
        ...(host.hasFragmentHooks ? { prepareFragment: host.prepareFragment, acceptFragment: host.acceptFragment } : {}), observe: (event) =>
        event.type === "completed" ? Promise.resolve() : host.observe(event) }],
      prepareSource: (source, resolvedCss) => {
        dependencies.prepareSource?.(source, resolvedCss)
        if (!entries) {
          entries = prepareToc(source, options)
          if (request.outline) outline = prepareToc(source, request.outline === true ? {} : request.outline, false)
          // Keep embedded head styles when later passes rebuild the prepared body.
          css = resolvedCss
          const snapshot = source.cloneNode(true) as HTMLElement
          snapshot.querySelectorAll("style").forEach((node) => node.remove())
          const root = document.documentElement.cloneNode(false) as HTMLElement
          const body = document.body.cloneNode(false) as HTMLElement
          body.innerHTML = snapshot.innerHTML
          root.append(body)
          html = root.outerHTML
        }
        fillTocPages(source, targets, labels)
        checkBudget()
      }
    })
    const metrics = report.diagnostics.performance
    operations += metrics.operations
    checkBudget()
    targets = locateTargets(entries!)
    labels = report.pageLabels
    const signature = JSON.stringify([report.pageCount, [...targets], labels])
    if (!entries!.length || signature === previousSignature) {
      const result: PaginationReport = {
        ...report,
        toc: { entries: resolveEntries(entries!, targets, labels), passes: pass },
        ...(outline ? { outline: resolveEntries(outline, locateTargets(outline), labels) } : {}),
        warnings: [...report.warnings, ...observerWarnings],
        diagnostics: { ...report.diagnostics, performance: {
          ...report.diagnostics.performance,
          totalMs: performance.now() - startedAt,
          operations
        } }
      }
      await host.observe({ type: "completed", ...result })
      return { ...result, warnings: [...report.warnings, ...observerWarnings],
        diagnostics: { ...result.diagnostics, warningCount: report.diagnostics.warningCount + observerWarnings.length } }
    }
    if (seen.has(signature)) throw new TocError("TOC_NOT_CONVERGED", "目录页码出现重复振荡")
    seen.add(signature)
    previousSignature = signature
  }
  throw new TocError("TOC_NOT_CONVERGED", `目录在 ${maxPasses} 轮分页后仍未稳定`)
}
