import type { RenderRequest } from "../contract.js"
import type { PaginationReport } from "../pagination-report.js"
import { sanitizeSnapshot } from "./sanitize-snapshot.js"
import { PageweftError } from "../errors.js"
import type { RenderUpdates } from "./render-updates.js"
import { waitForPageBackgrounds } from "./css-resources.js"
import { collectRemovedMedia } from "./media-diagnostics.js"
import type { PaginationDecision } from "../pagination-report.js"

const scopeTemplateIds = (area: HTMLElement, prefix: string) => {
  let serial = 0
  area.querySelectorAll("[id]").forEach((node) => { if (!node.closest("svg")) node.removeAttribute("id") })
  for (const svg of [...area.querySelectorAll("svg")].filter((node) => !node.parentElement?.closest("svg"))) {
    const ids = new Map<string, string>()
    const nodes = [svg, ...svg.querySelectorAll("*")]
    for (const node of nodes.filter((node) => node.id)) {
      const original = node.id
      let id: string
      do { id = `${prefix}-${serial++}` } while (document.getElementById(id))
      ids.set(original, id)
      node.id = id
    }
    const urls = (value: string) => value.replace(/url\(\s*(['"]?)#([^)'"\s]+)\1\s*\)/g,
      (match, _quote: string, id: string) => ids.has(id) ? `url(#${ids.get(id)})` : match)
    for (const node of nodes) {
      for (const attribute of [...node.attributes]) {
        const value = attribute.value
        const target = attribute.localName === "href" && value.startsWith("#") ? ids.get(value.slice(1)) : undefined
        node.setAttributeNS(attribute.namespaceURI, attribute.name, target ? `#${target}` : urls(value))
      }
      if (node.tagName.toLowerCase() === "style") node.textContent = urls(node.textContent ?? "")
    }
  }
}

/** Templates are ordinary HTML in the reserved page margins, shared by preview and print. */
export const applyPageTemplate = async (request: RenderRequest, report: PaginationReport, events?: RenderUpdates) => {
  if (!request.pageTemplate && !request.sections?.some(section => section.pageTemplate)) {
    return waitForPageBackgrounds(request, report, events)
  }
  const { margins, firstPageMargins, pages } = report.diagnostics.pageGeometry
  const mediaWarnings: string[] = [], mediaDecisions: PaginationDecision[] = []
  const style = document.createElement("style")
  style.dataset.pageweftTemplate = ""
  const disableNative = ["top-left-corner", "top-left", "top-center", "top-right", "top-right-corner",
    "bottom-left-corner", "bottom-left", "bottom-center", "bottom-right", "bottom-right-corner",
    "left-top", "left-middle", "left-bottom", "right-top", "right-middle", "right-bottom"]
    .map((name) => `@${name} { content: none !important; }`).join("\n")
  for (const rule of document.querySelector<HTMLStyleElement>("[data-pageweft-sheets]")?.sheet?.cssRules ?? []) {
    if (!(rule instanceof CSSPageRule)) continue
    rule.style.setProperty("margin", "0", "important")
    // Native margin boxes must not duplicate the HTML templates on named sheets.
    for (const child of rule.cssRules ?? []) {
      if ("style" in child) (child as CSSRule & { style: CSSStyleDeclaration }).style.setProperty("content", "none", "important")
    }
  }
  style.textContent = `
@page { margin: 0 !important; ${disableNative} }
@page:first { margin: 0 !important; ${disableNative} }
@page:left { margin: 0 !important; ${disableNative} }
@page:right { margin: 0 !important; ${disableNative} }
@page:blank { margin: 0 !important; ${disableNative} }
.h2p-page { background:var(--h2p-background, white) !important;
  width:var(--h2p-width) !important; height:var(--h2p-height) !important;
  padding:var(--h2p-margin-top) var(--h2p-margin-right) var(--h2p-margin-bottom) var(--h2p-margin-left) !important; }
:where([data-pageweft-header], [data-pageweft-footer]) { position:absolute; box-sizing:border-box;
  display:flex; align-items:center; font-size:10pt; line-height:1.3; }
:where([data-pageweft-page])::after { content:counter(pageweft-page, var(--pageweft-page-number-style, decimal)); }
:where([data-pageweft-pages])::after { content:counter(pageweft-pages, var(--pageweft-page-number-style, decimal)); }
[data-pageweft-resolved-number]::after { content:none !important; }
`
  document.head.append(style)
  for (const page of document.querySelectorAll<HTMLElement>(".h2p-output > .h2p-page")) {
    const number = Number(page.dataset.pageNumber)
    const label = report.pageLabels?.[number - 1]
    const sectionTemplate = label && label.section > 0 ? request.sections?.[label.section - 1]?.pageTemplate : undefined
    const template = { ...request.pageTemplate,
      ...(number === 1 ? request.pageTemplate?.firstPage : {}),
      ...sectionTemplate, ...(label?.sectionPage === 1 ? sectionTemplate?.firstPage : {}) }
    const margin = pages?.[number - 1]?.margins ?? (number === 1 ? firstPageMargins ?? margins : margins)
    for (const position of ["header", "footer"] as const) {
      const html = template[position]
      if (!html) continue
      const area = document.createElement("div")
      // The page's style containment isolates counters reset on the page itself.
      area.style.counterReset = `pageweft-page ${number} pageweft-pages ${report.pageCount}`
      area.setAttribute(`data-pageweft-${position}`, "")
      area.innerHTML = html
      sanitizeSnapshot(area)
      collectRemovedMedia(area, request, mediaWarnings, mediaDecisions, events, number)
      const slots: Record<string, string | undefined> = {
        "page": label?.label, "pages": label ? String(report.pageCount) : undefined,
        "physical-page": String(number), "section-page": label ? String(label.sectionPage) : undefined,
        "section-pages": label ? String(label.sectionPages) : undefined
      }
      for (const [slot, value] of Object.entries(slots)) {
        if (value === undefined) continue
        area.querySelectorAll(`[data-pageweft-${slot}]`).forEach(node => {
          node.textContent = value
          node.setAttribute("data-pageweft-resolved-number", "")
        })
      }
      // Repeated furniture is decorative; keep target IDs unique in the document body.
      area.setAttribute("aria-hidden", "true")
      scopeTemplateIds(area, `pageweft-${position}-${number}`)
      area.style.left = `${margin.left}mm`
      area.style.right = `${margin.right}mm`
      area.style.height = `${position === "header" ? margin.top : margin.bottom}mm`
      area.style[position === "header" ? "top" : "bottom"] = "0"
      page.append(area)
    }
  }
  const areas = [...document.querySelectorAll<HTMLElement>("[data-pageweft-header], [data-pageweft-footer]")]
  const images = areas.flatMap((area) => [...area.querySelectorAll<HTMLImageElement>("img")])
    .filter((image) => image.getClientRects().length > 0)
  images.forEach((image) => { image.loading = "eager" })
  const loaded = await Promise.allSettled(images.map((image) => image.decode()))
  await document.fonts.ready
  const warnings: string[] = []
  if (loaded.some((result) => result.status === "rejected")) {
    warnings.push("页眉或页脚图片加载失败")
  }
  for (const font of document.fonts) {
    const message = `字体资源加载失败：${font.family}`
    if (font.status === "error" && !report.warnings.includes(message)) warnings.push(message)
  }
  if (request.resourceMode === "error" && warnings.length) {
    throw new PageweftError("RESOURCE_FAILED", "layout", warnings.join("；"))
  }
  for (const message of warnings) {
    // Keep the report's existing warning list; only publish its notifications here.
    events?.emit({ type: "issue", issue: { code: "TEMPLATE_RESOURCE_FAILED", phase: "layout",
      message, action: "continue", pass: events.pass } })
  }
  const addedWarnings = [...mediaWarnings, ...warnings]
  const result = addedWarnings.length ? { ...report, warnings: [...report.warnings, ...addedWarnings],
    diagnostics: { ...report.diagnostics, warningCount: report.diagnostics.warningCount + addedWarnings.length,
      decisionCount: report.diagnostics.decisionCount + mediaDecisions.length,
      decisions: [...report.diagnostics.decisions, ...mediaDecisions].slice(0, 100) } } : report
  const completed = await waitForPageBackgrounds(request, result, events)
  for (const area of areas) {
    if (area.scrollHeight > area.clientHeight + 1 || area.scrollWidth > area.clientWidth + 1) {
      throw new PageweftError("CONTENT_OVERSIZE", "layout", "页眉或页脚超出预留边距；请增加对应边距或缩小模板内容")
    }
  }
  return completed
}
