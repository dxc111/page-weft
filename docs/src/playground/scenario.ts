import type { PaginatedView, PaginatedViewRequest, RenderOptions, RenderEventHandler } from "../../../src/index.js"

export type PlaygroundScenario = Readonly<{
  request: PaginatedViewRequest & { source: string }
  options?: Omit<RenderOptions, "signal">
  prepareSource?: (source: Document) => void
}>

/** Interactive previews have no deadline; copied integration examples retain their 30 s default. */
export const scenarioOptions = (scenario: PlaygroundScenario, target: "preview" | "browser" | "node") => {
  const options = scenario.options ?? {}
  if (target === "preview") return { ...options, timeoutMs: options.timeoutMs ?? 0 }
  return { timeoutMs: 30_000, ...options,
    ...(target === "node" && scenario.prepareSource ? { scripts: { ...options.scripts, enabled: true } } : {}) }
}

export const renderScenario = (view: PaginatedView, scenario: PlaygroundScenario, signal: AbortSignal, nonce?: string, onEvent?: RenderEventHandler) => {
  let source: PaginatedViewRequest["source"] = scenario.request.source
  if (scenario.prepareSource) {
    const document = new DOMParser().parseFromString(scenario.request.source, "text/html")
    scenario.prepareSource(document)
    source = document.documentElement
  }
  const options = scenarioOptions(scenario, "preview")
  return view.render({ ...scenario.request, source }, { ...options,
    ...(onEvent ? { onEvent } : {}),
    ...(nonce && options.scripts?.enabled ? { scripts: { ...options.scripts, nonce } } : {}), signal })
}
