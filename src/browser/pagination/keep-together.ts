import type { PageWriter } from "./page-writer.js"
import { isLayoutElement, type LayoutElement } from "./layout-element.js"
import type { Snapshot } from "./source.js"
import { hasBlockChildren } from "./source.js"
import { canSplitText, textLead } from "./text.js"
import { layoutLead, layoutPlan } from "./layout-fragment.js"

const avoid = (value: string) => value === "avoid" || value === "avoid-page"
const forced = (value: string) => ["always", "page", "left", "right", "recto", "verso"].includes(value)

const anonymousSpace = (node: Element) => node.hasAttribute("data-h2p-anonymous-text") && !node.textContent?.trim()
const nextContentSibling = (node: Element) => {
  let next = node.nextElementSibling
  while (next && anonymousSpace(next)) next = next.nextElementSibling
  return next
}

const contentLead = (source: LayoutElement, writer: PageWriter, snapshot: Snapshot): LayoutElement => {
  if (!(source instanceof HTMLElement) || avoid(snapshot.styleOf(source).breakInside) ||
    source.matches("img,svg,canvas,video,iframe,table,pre")) return source.cloneNode(true) as LayoutElement
  const plan = layoutPlan(source)
  if (plan) return layoutLead(plan, node => contentLead(node, writer, snapshot))
  if (hasBlockChildren(source, snapshot.styleOf) && !["flex", "grid", "inline-flex", "inline-grid"].includes(snapshot.styleOf(source).display)) {
    const shell = source.cloneNode(false) as HTMLElement
    for (const child of source.children) {
      if (!isLayoutElement(child)) continue
      if (snapshot.styleOf(child).display === "none" || anonymousSpace(child)) { shell.append(child.cloneNode(true)); continue }
      shell.append(contentLead(child, writer, snapshot))
      break
    }
    return shell
  }
  return canSplitText(source) ? textLead(source, writer) : source.cloneNode(true) as LayoutElement
}

// Keep an introductory list item with the first branch, without requiring the
// entire nested list to fit. Each level contributes its first content block.
const listLead = (list: HTMLElement): HTMLElement => {
  const clone = list.cloneNode(false) as HTMLElement
  const item = list.querySelector<HTMLElement>(":scope > li")
  if (!item) return clone
  const lead = item.cloneNode(true) as HTMLElement
  const first = [...lead.children].find(child => !anonymousSpace(child))
  if (first) {
    const nested = nextContentSibling(first)
    for (const child of [...lead.children]) if (child !== first) child.remove()
    if (nested instanceof HTMLElement && nested.matches("ol,ul")) lead.append(listLead(nested))
  }
  clone.append(lead)
  return clone
}

/** Test adjacent blocks in their real ancestor path, without committing trial footnotes. */
export const keepTogether = (
  source: LayoutElement, path: ReadonlyArray<HTMLElement>, writer: PageWriter, snapshot: Snapshot
) => {
  const nested = nextContentSibling(source)
  if (writer.items > 0 && source.parentElement?.tagName === "LI" &&
      nested instanceof HTMLElement && nested.matches("ol,ul") &&
      snapshot.styleOf(source).pageEnd === snapshot.styleOf(nested).pageStart &&
      !forced(snapshot.styleOf(source).breakAfter) && !forced(snapshot.styleOf(nested).breakBefore)) {
    const intro = source.cloneNode(true) as LayoutElement
    const lead = listLead(nested)
    const trials = [writer.startTrial(source, intro, path), writer.startTrial(nested, lead, path)]
    let move = false
    try {
      const height = lead.getBoundingClientRect().bottom - intro.getBoundingClientRect().top
      writer.metrics.geometryReads += 2
      move = height <= writer.pageContent.clientHeight + .75 && !trials.every(trial => trial.fits())
    } finally { for (const trial of trials.reverse()) trial.dispose() }
    if (move) writer.nextPage()
  }
  const group = [source]
  let previous = source
  let next = source.nextElementSibling
  while (next) {
    if (!isLayoutElement(next) || snapshot.styleOf(next).display === "none") { next = next.nextElementSibling; continue }
    const before = snapshot.styleOf(previous).breakAfter
    const after = snapshot.styleOf(next).breakBefore
    if (snapshot.styleOf(previous).pageEnd !== snapshot.styleOf(next).pageStart ||
        forced(before) || forced(after) || (!avoid(before) && !avoid(after))) break
    group.push(next)
    previous = next
    next = next.nextElementSibling
  }
  if (group.length < 2) return
  if (writer.items === 0) return
  const pieces = group.map((element, index) => index === group.length - 1
    ? contentLead(element, writer, snapshot) : element.cloneNode(true) as LayoutElement)
  const trials = group.map((element, index) => writer.startTrial(element, pieces[index]!, path))
  try {
    if (trials.every((trial) => trial.fits())) return
    const bounds = pieces.map(piece => piece.getBoundingClientRect())
    writer.metrics.geometryReads += pieces.length + 1
    if (Math.max(...bounds.map(rect => rect.bottom)) - Math.min(...bounds.map(rect => rect.top)) > writer.pageContent.clientHeight + .75) {
      writer.recordDecision({ code: "BREAK_AVOID_RELAXED", sourceRef: snapshot.refOf(source),
        page: Number(writer.page.dataset.pageNumber), decision: "group-exceeds-page" })
      return
    }
  } finally { for (const trial of trials.reverse()) trial.dispose() }
  writer.nextPage()
}
