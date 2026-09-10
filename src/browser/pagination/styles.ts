import type { RenderRequest } from "../../contract.js"
import { usePrintMedia } from "./print-media.js"
import { resolvePageGeometry } from "./page-rules.js"

export const installStyles = (request: RenderRequest, sourceCss: string, footnoteAreaCss: string) => {
  const sourceStyle = document.createElement("style")
  sourceStyle.dataset.h2pSourceStyle = ""
  sourceStyle.textContent = sourceCss
  document.head.append(sourceStyle)
  usePrintMedia(sourceStyle.sheet)
  const geometry = resolvePageGeometry(request, sourceStyle.sheet)
  const { width, height, margins, firstPageMargins } = geometry
  const contentWidth = width - margins.left - margins.right
  const contentHeight = height - margins.top - margins.bottom
  const firstContentWidth = firstPageMargins
    ? width - firstPageMargins.left - firstPageMargins.right
    : contentWidth
  const firstContentHeight = firstPageMargins
    ? height - firstPageMargins.top - firstPageMargins.bottom
    : contentHeight
  const style = document.createElement("style")
  style.textContent = `@page {
  size: ${width}mm ${height}mm;
  margin: ${margins.top}mm ${margins.right}mm ${margins.bottom}mm ${margins.left}mm;
}
${firstPageMargins ? `@page:first {
  size: ${width}mm ${height}mm;
  margin: ${firstPageMargins.top}mm ${firstPageMargins.right}mm ${firstPageMargins.bottom}mm ${firstPageMargins.left}mm;
}` : ""}
html, body { margin: 0 !important; padding: 0 !important; background: white !important; }
.h2p-source {
  position: absolute !important; left: -100000px !important; top: 0 !important;
  width: ${contentWidth}mm !important; visibility: hidden !important;
}
.h2p-output { margin: 0 !important; padding: 0 !important; contain: layout style; }
.h2p-page {
  width: ${contentWidth}mm !important; height: ${contentHeight}mm !important;
  margin: 0 !important; padding: 0 !important;
  position: relative !important;
  display: block !important; overflow: hidden !important; box-sizing: border-box !important;
  background: white !important; break-after: auto !important;
  contain: layout style paint !important;
}
${firstPageMargins ? `.h2p-page[data-page-number="1"] {
  width: ${firstContentWidth}mm !important; height: ${firstContentHeight}mm !important;
}` : ""}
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
  return geometry
}
