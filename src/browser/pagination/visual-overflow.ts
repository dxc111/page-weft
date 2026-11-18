import type { PaginationDiagnostics } from "../../pagination-report.js"

/** DOM border boxes cannot detect native-print paint loss, masks or filter ink. */
export const collectVisualOverflow = (pages: ReadonlyArray<HTMLElement>): NonNullable<PaginationDiagnostics["visualOverflow"]> => {
  const findings: NonNullable<PaginationDiagnostics["visualOverflow"]>["items"][number][] = []
  let count = 0
  for (const [index, page] of pages.entries()) {
    const content = page.querySelector<HTMLElement>(".h2p-page-content")
    if (!content) continue
    const area = content.getBoundingClientRect()
    const clips = new Map<Element, { left: number; right: number; top: number; bottom: number }>()
    for (const node of content.querySelectorAll<HTMLElement | SVGElement>("*")) {
      const parent = node.parentElement!
      const clip = { ...(clips.get(parent) ?? { left: -Infinity, right: Infinity, top: -Infinity, bottom: Infinity }) }
      if (parent !== content) {
        const style = getComputedStyle(parent), rect = parent.getBoundingClientRect()
        if (["hidden", "clip", "scroll", "auto"].includes(style.overflowX)) {
          clip.left = Math.max(clip.left, rect.left); clip.right = Math.min(clip.right, rect.right)
        }
        if (["hidden", "clip", "scroll", "auto"].includes(style.overflowY)) {
          clip.top = Math.max(clip.top, rect.top); clip.bottom = Math.min(clip.bottom, rect.bottom)
        }
      }
      clips.set(node, clip)
      if (node.classList.contains("h2p-float-content")) continue
      const rect = node.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) continue
      const left = Math.max(rect.left, clip.left), right = Math.min(rect.right, clip.right)
      const top = Math.max(rect.top, clip.top), bottom = Math.min(rect.bottom, clip.bottom)
      if (left >= right || top >= bottom) continue
      const overflow = { left: Math.max(0, area.left - left), right: Math.max(0, right - area.right),
        top: Math.max(0, area.top - top), bottom: Math.max(0, bottom - area.bottom) }
      if (Math.max(...Object.values(overflow)) <= 1 || getComputedStyle(node).visibility === "hidden") continue
      count++
      if (findings.length < 100) findings.push({ page: index + 1,
        sourceRef: node.closest<HTMLElement>("[data-h2p-source-ref]")?.dataset.h2pSourceRef ?? "source-unknown", ...overflow })
    }
  }
  return { count, items: findings }
}
