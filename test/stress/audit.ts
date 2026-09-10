import type { PaginationReport } from "../../src/pagination-report.js"

export type Finding = { code: string; detail: string; page?: number }
/** Independent DOM checks: do not trust the paginator's overflow report alone. */
export function audit({ html, report }: { html: string; report: PaginationReport }) {
  const source = new DOMParser().parseFromString(html, "text/html")
  const output = document.querySelector<HTMLElement>(".h2p-output")!
  const findings: Finding[] = []
  const add = (code: string, detail: string, page?: number) => findings.push({ code, detail, ...(page === undefined ? {} : { page }) })
  const pageOf = (node: Element) => Number(node.closest<HTMLElement>(".h2p-page")?.dataset.pageNumber)
  const body = [...output.querySelectorAll<HTMLElement>(".h2p-page-body, .h2p-footnotes")]
  const all = (selector: string) => body.flatMap(b => [...b.querySelectorAll<HTMLElement>(selector)])
  const originals = [...source.querySelectorAll<HTMLElement>("[data-stress-text]")]
  const tokens = new Map<string, HTMLElement[]>()
  for (const node of all("[data-stress-text]")) {
    if (node.closest("[data-h2p-span-continuation]")) continue
    const key = node.dataset.stressText!
    const copies = tokens.get(key) ?? []; copies.push(node); tokens.set(key, copies)
  }
  for (const original of originals) {
    const key = original.dataset.stressText!
    const copies = tokens.get(key) ?? []
    const expected = original.textContent ?? ""
    const valid = original.closest("thead")
      ? copies.length > 0 && copies.every(n => n.textContent === expected)
      : copies.map(n => n.textContent).join("") === expected
    if (!valid) add(!copies.length && original.closest('[role~="doc-footnote"], [data-footnote], [data-stress-note]') ? "NOTE_MARKUP_LOST" : "TEXT_CHANGED", `token ${key}: ${expected.length} source chars, ${copies.map(n => n.textContent).join("").length} marked output chars`, copies[0] ? pageOf(copies[0]) : undefined)
  }
  const inputIds = [...source.querySelectorAll("[id]")].map(n => n.id)
  const outputIds = all("[id]").map(n => n.id)
  const ids = new Map<string, number>()
  for (const id of outputIds) ids.set(id, (ids.get(id) ?? 0) + 1)
  for (const id of new Set(inputIds)) if (!ids.has(id)) add("ID_MISSING", id)
  for (const [id, count] of ids) if (count !== 1) add("ID_DUPLICATED", id)
  for (const link of all('a[href^="#"]')) {
    const target = decodeURIComponent(link.getAttribute("href")!.slice(1))
    if (target && !document.getElementById(target)) add("LINK_BROKEN", target, pageOf(link))
  }
  const images = all("[data-stress-image]") as HTMLImageElement[]
  for (const original of source.querySelectorAll<HTMLElement>("[data-stress-image]")) {
    const copies = images.filter(i => i.dataset.stressImage === original.dataset.stressImage)
    if (copies.length !== 1) add("IMAGE_COUNT", `${original.dataset.stressImage}: ${copies.length}`)
  }
  for (const image of images) if (!image.complete || !image.naturalWidth) add("IMAGE_UNLOADED", image.id, pageOf(image))
  const pages = [...output.querySelectorAll<HTMLElement>(".h2p-page")]
  for (const page of pages) {
    const number = Number(page.dataset.pageNumber), content = page.querySelector<HTMLElement>(".h2p-page-content")!
    if (content.scrollHeight - content.clientHeight > 1 || content.scrollWidth - content.clientWidth > 1) {
      add("BOX_OVERFLOW", `vertical ${content.scrollHeight - content.clientHeight}px; horizontal ${content.scrollWidth - content.clientWidth}px`, number)
    }
    const rect = page.getBoundingClientRect(), geometry = report.diagnostics.pageGeometry
    if (Math.abs(rect.width - geometry.width * 96 / 25.4) > 1 || Math.abs(rect.height - geometry.height * 96 / 25.4) > 1) add("PAGE_SIZE", `${rect.width}x${rect.height}`, number)
    const empty = !content.textContent?.trim() && !content.querySelector("img,svg,table,[data-stress-box]")
    if (empty && page.dataset.pageBlank !== "true") add("EMPTY_PAGE", "Unmarked empty page", number)
    for (const region of page.querySelectorAll<HTMLElement>(".h2p-page-body, .h2p-footnotes")) {
      const bounds = region.getBoundingClientRect()
      for (const node of region.querySelectorAll<HTMLElement>("[data-stress-text], [data-stress-image], .h2p-footnote-body")) {
        const range = document.createRange()
        range.selectNodeContents(node)
        const rects = node.hasAttribute("data-stress-image") ? [node.getBoundingClientRect()] : [...range.getClientRects()]
        const bad = rects.filter(r => r.width > 0 && r.height > 0 &&
          (r.left < bounds.left - 1 || r.right > bounds.right + 1 || r.top < bounds.top - 1 || r.bottom > bounds.bottom + 1))
        if (bad.length) add("INK_OUTSIDE", `${node.dataset.stressText ?? node.id}: ${bad.length} rects; overflow px L/R/T/B ${[
          Math.max(0, ...bad.map(r => bounds.left - r.left)), Math.max(0, ...bad.map(r => r.right - bounds.right)),
          Math.max(0, ...bad.map(r => bounds.top - r.top)), Math.max(0, ...bad.map(r => r.bottom - bounds.bottom))
        ].map(n => n.toFixed(2)).join("/")}`, number)
      }
    }
  }
  for (const sourceNode of source.querySelectorAll<HTMLElement>("[data-stress-side]")) {
    const target = document.getElementById(sourceNode.id)
    if (!target) continue
    const right = ["right", "recto"].includes(sourceNode.dataset.stressSide!)
    if (pageOf(target) % 2 !== (right ? 1 : 0)) add("PAGE_SIDE", sourceNode.id, pageOf(target))
  }
  for (const slot of all("[data-pageweft-page-number]")) {
    const target = document.getElementById(slot.dataset.pageweftPageNumber!)
    if (!target || slot.textContent !== String(pageOf(target))) add("TOC_PAGE", slot.textContent ?? "", pageOf(slot))
  }
  const calls = all("[data-h2p-footnote-ref]")
  const outputNotes = all("[data-h2p-footnote-id]")
  for (const note of source.querySelectorAll<HTMLElement>('[role~="doc-footnote"][id], [data-footnote][id], [data-stress-note][id]')) {
    const copies = outputNotes.filter(n => n.dataset.h2pFootnoteId === note.id)
    if (!copies.length) { add("NOTE_NOT_EXTRACTED", note.id); continue }
    const actual = copies.map(n => n.querySelector(".h2p-footnote-body")?.textContent ?? "").join("")
    if (actual !== note.textContent) add("NOTE_TEXT_CHANGED", `${note.id}: ${note.textContent?.length} != ${actual.length}`, copies[0] ? pageOf(copies[0]) : undefined)
    for (const tag of ["em", "strong", "a"]) if (note.querySelector(tag) && !copies.some(n => n.querySelector(tag))) add("NOTE_FORMAT_LOST", `${note.id}: ${tag}`)
  }
  for (const call of calls) {
    const id = call.dataset.h2pFootnoteRef
    const notes = outputNotes.filter(n => n.dataset.h2pFootnoteId === id)
    if (!notes.length) add("FOOTNOTE_MISSING", String(id), pageOf(call))
    else if (["line", "block"].includes(call.dataset.h2pFootnotePolicy ?? "") && pageOf(notes[0]!) !== pageOf(call)) add("FOOTNOTE_SEPARATED", String(id), pageOf(call))
  }
  return { findings, pages: pages.length, tokens: originals.length, images: images.length,
    textChars: originals.reduce((n, node) => n + (node.textContent?.length ?? 0), 0) }
}
