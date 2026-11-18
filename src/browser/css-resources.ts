import type { RenderRequest } from "../contract.js"
import { PageweftError } from "../errors.js"
import type { PaginationDecision, PaginationReport } from "../pagination-report.js"
import { warn, type RenderUpdates } from "./render-updates.js"

/** Computed styles resolve relative URLs and discard inactive CSS declarations. */
const imageUrls = (value: string) => [...value.matchAll(/url\(\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([^)]*))\s*\)/gi)]
  .map(match => (match[1] ?? match[2] ?? match[3] ?? "").trim()
    .replace(/\\([\da-f]{1,6})\s?|\\([^\r\n])/gi, (_match, hex: string | undefined, character: string) =>
      hex ? String.fromCodePoint(parseInt(hex, 16) || 0xfffd) : character))

const splitImages = (value: string) => {
  const parts: string[] = []
  let depth = 0, quote = "", start = 0
  for (let i = 0; i < value.length; i++) {
    const c = value[i]!
    if (c === "\\") { i++; continue }
    if (quote) { if (c === quote) quote = ""; continue }
    if (c === '"' || c === "'") quote = c
    else if (c === "(") depth++
    else if (c === ")") depth--
    else if (c === "," && depth === 0) { parts.push(value.slice(start, i)); start = i + 1 }
  }
  parts.push(value.slice(start))
  return parts
}

const supportedType = async (type: string) => {
  if (type === "image/svg+xml") return true
  const decoder = (globalThis as typeof globalThis & {
    ImageDecoder?: { isTypeSupported: (type: string) => Promise<boolean> }
  }).ImageDecoder
  return decoder ? decoder.isTypeSupported(type) : ["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/bmp", "image/x-icon"].includes(type)
}

const activeImageUrls = async (value: string): Promise<string[]> => (await Promise.all(splitImages(value).map(async layer => {
  const set = layer.trim().match(/^(?:-webkit-)?image-set\(([\s\S]*)\)$/i)
  if (!set) return imageUrls(layer)
  const candidates = []
  for (const option of splitImages(set[1]!)) {
    const type = option.match(/\btype\("([^"]+)"\)/i)?.[1]
    if (type && !await supportedType(type)) continue
    // CSSOM normalizes string image sources to url() and resolutions to dppx.
    const density = option.match(/\s([\d.]+)(dppx|x|dpi|dpcm)\b/i)
    const resolution = density ? Number(density[1]) * (density[2] === "dpi" ? 1 / 96 : density[2] === "dpcm" ? 2.54 / 96 : 1) : 1
    candidates.push({ resolution, urls: imageUrls(option) })
  }
  candidates.sort((a, b) => a.resolution - b.resolution)
  return (candidates.find(candidate => candidate.resolution >= devicePixelRatio) ?? candidates.at(-1))?.urls ?? []
}))).flat()

export type BackgroundFailure = Readonly<{ element: Element; url: string; pseudo?: string }>
const resources = new Map<string, { image: HTMLImageElement; ready: Promise<boolean> }>()
const reportedFailures = new Set<string>()
const failureKey = (sourceRef: string, url: string, pseudo?: string) => JSON.stringify([sourceRef, url, pseudo])
export const resetBackgroundResources = () => { resources.clear(); reportedFailures.clear() }

export const recordSourceBackgroundFailure = ({ element, url, pseudo }: BackgroundFailure, sourceRef: string) => {
  // Deep clones otherwise only retain their outer fragment's source reference.
  element.setAttribute("data-h2p-background-ref", sourceRef)
  reportedFailures.add(failureKey(sourceRef, url, pseudo))
}

export const waitForBackgroundImages = async (roots: ReadonlyArray<Element>, descendants = true): Promise<BackgroundFailure[]> => {
  const uses: BackgroundFailure[] = []
  const elements = new Set(roots.flatMap(root => descendants ? [root, ...root.querySelectorAll("*")] : [root]))
  const values = new Map<string, Promise<string[]>>()
  for (const element of elements) {
    const ownStyle = getComputedStyle(element)
    if (ownStyle.display === "none" || (element.getClientRects().length === 0 && ownStyle.display !== "contents")) continue
    if (ownStyle.display === "contents") {
      let hidden = false
      for (let parent = element.parentElement; parent; parent = parent.parentElement) {
        if (getComputedStyle(parent).display === "none") { hidden = true; break }
      }
      if (hidden) continue
    }
    for (const pseudo of [undefined, "::before", "::after"]) {
      const style = pseudo ? getComputedStyle(element, pseudo) : ownStyle
      if (style.display === "none" || (pseudo && ["none", "normal"].includes(style.content))) continue
      const value = style.backgroundImage
      if (value === "none") continue
      if (!values.has(value)) values.set(value, activeImageUrls(value))
      for (const url of await values.get(value)!) {
        if (!resources.has(url)) {
          const image = new Image()
          image.src = url
          resources.set(url, { image, ready: image.decode().then(() => true, () => false) })
        }
        uses.push({ element, url, ...(pseudo ? { pseudo } : {}) })
      }
    }
  }
  const failed = new Set<string>()
  await Promise.all([...resources].map(async ([url, resource]) => { if (!await resource.ready) failed.add(url) }))
  return uses.filter(use => failed.has(use.url))
}

/** Page and fragment selectors can activate backgrounds absent from the source tree. */
export const waitForPageBackgrounds = async (request: RenderRequest, report: PaginationReport, events?: RenderUpdates) => {
  const failures = await waitForBackgroundImages([...document.querySelectorAll(".h2p-output > .h2p-page")])
  const reportedElements = new WeakMap<Element, Set<string>>()
  const warnings: string[] = [], decisions: PaginationDecision[] = []
  for (const { element, url, pseudo } of failures) {
    const page = Number(element.closest<HTMLElement>(".h2p-page")?.dataset.pageNumber) || null
    const ownRef = element.getAttribute("data-h2p-background-ref") ?? element.getAttribute("data-h2p-source-ref")
    const sourceRef = ownRef ?? element.closest<HTMLElement>("[data-h2p-source-ref]")?.dataset.h2pSourceRef ??
      `template-${page}-${element.closest("[data-pageweft-header]") ? "header" : element.closest("[data-pageweft-footer]") ? "footer" : "page"}`
    const message = `CSS 背景资源加载失败：${url} (${sourceRef}${pseudo ?? ""})`
    if (request.resourceMode === "error") throw new PageweftError("RESOURCE_FAILED", "layout", message)
    // Keep full identities independently of the report's bounded warning list.
    // Distinct descendants without their own ref must not collapse into a parent.
    const reported = ownRef ? reportedFailures : reportedElements.get(element) ?? new Set<string>()
    const key = failureKey(sourceRef, url, pseudo)
    if (reported.has(key)) continue
    reported.add(key)
    if (!ownRef) reportedElements.set(element, reported)
    warn(warnings, events, "RESOURCE_BACKGROUND_FAILED", message, { sourceRef, ...(page ? { page } : {}) })
    decisions.push({ code: "RESOURCE_BACKGROUND_FAILED", sourceRef, page, decision: "continue-without-background", url,
      ...(pseudo ? { pseudo } : {}) })
  }
  return warnings.length ? { ...report, warnings: [...report.warnings, ...warnings],
    diagnostics: { ...report.diagnostics, warningCount: report.diagnostics.warningCount + warnings.length,
      decisionCount: report.diagnostics.decisionCount + decisions.length,
      decisions: [...report.diagnostics.decisions, ...decisions].slice(0, 100) } } : report
}
