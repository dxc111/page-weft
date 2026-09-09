import type { PageWriter } from "./page-writer.js"
import { isLayoutElement, type LayoutElement } from "./layout-element.js"
import type { Snapshot } from "./source.js"

const avoid = (value: string) => value === "avoid" || value === "avoid-page"
const forced = (value: string) => ["always", "page", "left", "right", "recto", "verso"].includes(value)

/** Test adjacent blocks in their real ancestor path, without committing trial footnotes. */
export const keepTogether = (
  source: LayoutElement, path: ReadonlyArray<HTMLElement>, writer: PageWriter, snapshot: Snapshot
) => {
  const group = [source]
  let previous = source
  let next = source.nextElementSibling
  while (next) {
    if (!isLayoutElement(next) || snapshot.styleOf(next).display === "none") { next = next.nextElementSibling; continue }
    const before = snapshot.styleOf(previous).breakAfter
    const after = snapshot.styleOf(next).breakBefore
    if (forced(before) || forced(after) || (!avoid(before) && !avoid(after))) break
    group.push(next)
    previous = next
    next = next.nextElementSibling
  }
  if (group.length < 2) return
  const bounds = group.map((element) => element.getBoundingClientRect())
  writer.metrics.geometryReads += group.length + 1
  if (Math.max(...bounds.map((rect) => rect.bottom)) - Math.min(...bounds.map((rect) => rect.top)) > writer.pageContent.clientHeight + .75) {
    writer.recordDecision({ code: "BREAK_AVOID_RELAXED", sourceRef: snapshot.refOf(source),
      page: Number(writer.page.dataset.pageNumber), decision: "group-exceeds-page" })
    return
  }
  if (writer.items === 0) return
  const trials = group.map((element) => writer.startTrial(element, element.cloneNode(true) as LayoutElement, path))
  try {
    if (trials.every((trial) => trial.fits())) return
  } finally { for (const trial of trials.reverse()) trial.dispose() }
  writer.nextPage()
}
