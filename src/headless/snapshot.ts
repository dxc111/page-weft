import preparationRuntimeSource from "../browser/preparation-runtime-source.js"
import type { ResolvedFailure } from "../browser/failure-policy.js"

/** CDP executes the compiled runtime with JSON data, including while source scripts are disabled. */
export const snapshotExpression = (html: string, resolutions: ReadonlyArray<ResolvedFailure> = []) =>
  `(() => { ${preparationRuntimeSource};return PageweftPreparation.sealSnapshot(${JSON.stringify(html)},${JSON.stringify(resolutions)}) })()`

export const preparationStyleExpression = (html: string) =>
  `(() => { ${preparationRuntimeSource};return PageweftPreparation.prepareStyleDocument(PageweftPreparation.sanitizeMediaHtml(${JSON.stringify(html)})) })()`
