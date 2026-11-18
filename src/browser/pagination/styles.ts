import type { RenderRequest } from "../../contract.js"
import { usePrintMedia } from "./print-media.js"
import { createPageRules } from "./page-rules.js"
import { normalizePageSelectors } from "./page-selectors.js"

export const installStyles = (request: RenderRequest, sourceCss: string, footnoteAreaCss: string) => {
  const sourceStyle = document.createElement("style")
  sourceStyle.dataset.h2pSourceStyle = ""
  const normalized = normalizePageSelectors(sourceCss)
  sourceStyle.textContent = normalized.css
  document.head.append(sourceStyle)
  usePrintMedia(sourceStyle.sheet)
  const pageRules = createPageRules(request, sourceStyle.sheet, normalized.definitions)
  const { width, height, margins } = pageRules.geometry
  const contentWidth = width - margins.left - margins.right
  const contentHeight = height - margins.top - margins.bottom
  const style = document.createElement("style")
  style.textContent = `@page {
  size: ${width}mm ${height}mm;
  margin: ${margins.top}mm ${margins.right}mm ${margins.bottom}mm ${margins.left}mm;
}
html, body { margin: 0 !important; padding: 0 !important; background: transparent !important; }
.h2p-source {
  position: absolute !important; left: -100000px !important; top: 0 !important;
  width: ${contentWidth}mm !important; visibility: hidden !important;
}
.h2p-output { margin: 0 !important; padding: 0 !important; contain: layout style; }
.h2p-page {
  width: var(--h2p-content-width, ${contentWidth}mm) !important;
  height: var(--h2p-content-height, ${contentHeight}mm) !important;
  margin: 0 !important; padding: 0 !important;
  position: relative !important;
  display: block !important; overflow: hidden !important; box-sizing: border-box !important;
  background: transparent !important; break-after: auto !important;
  contain: layout style paint !important;
}
/* Only the generated sheet chooses the native print page; descendants already have final breaks. */
.h2p-page * { page: auto !important; }
.h2p-page-complete { break-after: page !important; }
.h2p-page-content {
  width: 100% !important; height: 100% !important; min-width: 0 !important;
  position: relative !important; display: flex !important; flex-direction: column !important;
  overflow: visible !important;
}
.h2p-page-body {
  width: 100% !important; min-width: 0 !important; min-height: 0 !important;
  flex: 1 1 auto !important; position: relative !important; display: flow-root !important;
  overflow: visible !important;
}
.h2p-footnotes {
  flex: 0 0 auto !important; display: block !important; font-size: .82em;
  line-height: 1.3; margin-top: 2mm; padding-top: 1.5mm;
  border-top: .2mm solid currentColor;
}
.h2p-footnotes:empty { display: none !important; }
${request.annotations?.layout === "padding" ? `
.h2p-page-content { box-sizing: border-box !important; padding-right: 0 !important; }
.h2p-page-annotated > .h2p-page-content { padding-right: calc(var(--h2p-annotation-width) + var(--h2p-annotation-gap)) !important; }
.h2p-annotations { position: absolute !important; top: 0 !important; right: 0 !important; width: var(--h2p-annotation-width) !important; height: 100% !important; box-sizing: border-box !important; }
` : `
.h2p-page-annotated > .h2p-page-content { flex-direction: row !important; gap: var(--h2p-annotation-gap) !important; }
.h2p-main-flow { flex: 1 1 0 !important; min-width: 0 !important; height: 100% !important; display: flex !important; flex-direction: column !important; }
.h2p-annotations { flex: 0 0 var(--h2p-annotation-width) !important; height: 100% !important; position: relative !important; box-sizing: border-box !important; }
`}
.h2p-annotations[hidden] { display: none !important; }
:where(.h2p-annotations) { font-size: .82em; line-height: 1.4; }
.h2p-annotation { position: absolute !important; top: 0; left: 0 !important; width: 100% !important; margin: 0 !important; box-sizing: border-box !important; display: flow-root !important; overflow-wrap: anywhere; }
.h2p-annotation-body { margin: 0 !important; display: flow-root; }
.h2p-annotation-continuation, .h2p-annotation-next { font-size: .85em; opacity: .7; }
.h2p-annotation-continuation::before { content: var(--pageweft-annotation-continuation, "(续) "); }
.h2p-annotation-next::before { content: var(--pageweft-annotation-next, "(下页续)"); }
.h2p-footnote { display: grid !important; grid-template-columns: max-content minmax(0, 1fr) !important; gap: .5em !important; }
.h2p-footnote[data-h2p-footnote-display="inline"],
.h2p-footnote[data-h2p-footnote-display="compact"] {
  display: inline-grid !important; width: auto !important; max-width: 100% !important;
  margin: 0 1em .35em 0 !important; vertical-align: top !important;
}
.h2p-footnote[data-h2p-footnote-display="block"] + .h2p-footnote { margin-top: .6em !important; }
.h2p-footnote-marker { grid-column: 1 !important; }
.h2p-footnote-body { grid-column: 2 !important; margin: 0 !important; }
.h2p-footnote-body[data-h2p-footnote-continuation]::before { content: var(--pageweft-footnote-continuation, "(续) "); font-style: italic; }
[data-h2p-footnote-ref] { font-size: .75em; line-height: 0; vertical-align: super; }
.h2p-transform-slot, .h2p-scale-slot { width: 100% !important; position: relative !important; }
.h2p-float-slot::before, .h2p-float-slot::after, .h2p-float-content::before, .h2p-float-content::after { content: none !important; }
.h2p-transform-slot > *, .h2p-scaler { transform-origin: top left !important; }
.h2p-scaler { position: absolute !important; inset: 0 auto auto 0 !important; width: 100% !important; }
/* Chromium otherwise fragments transformed tables again at their unscaled height. */
@media print { .h2p-scaler table { display: inline-table !important; } }
[data-h2p-anonymous-text] { display: inline !important; }
[data-h2p-container-fragment] {
  height: auto !important; min-height: 0 !important; max-height: none !important;
  overflow: visible !important;
}
[data-h2p-container-fragment="continuation"][data-h2p-decoration="slice"],
[data-h2p-container-fragment="middle"][data-h2p-decoration="slice"],
[data-h2p-container-fragment="last"][data-h2p-decoration="slice"] {
  margin-top: 0 !important; padding-top: 0 !important; border-top-width: 0 !important;
  border-top-left-radius: 0 !important; border-top-right-radius: 0 !important;
}
[data-h2p-container-fragment="first"][data-h2p-decoration="slice"],
[data-h2p-container-fragment="middle"][data-h2p-decoration="slice"] {
  margin-bottom: 0 !important; padding-bottom: 0 !important; border-bottom-width: 0 !important;
  border-bottom-left-radius: 0 !important; border-bottom-right-radius: 0 !important;
}
[data-h2p-fragment="middle"], [data-h2p-fragment="last"] { margin-top: 0 !important; }
[data-h2p-fragment="first"], [data-h2p-fragment="middle"] { margin-bottom: 0 !important; }
li[data-h2p-fragment="middle"], li[data-h2p-fragment="last"] { list-style: none !important; }
li[data-h2p-list-continuation] { list-style: none !important; }
table[data-h2p-table-fragment] { width: 100%; border-collapse: collapse; }
thead { break-inside: avoid !important; }
tr { break-inside: avoid !important; }
${footnoteAreaCss ? `.h2p-footnotes { ${footnoteAreaCss} }` : ""}
`
  document.head.append(style)
  return pageRules
}
