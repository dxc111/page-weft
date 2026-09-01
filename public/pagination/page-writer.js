import { fitsPage, scaleInto, wrapTransformed } from "./geometry.js"
import { decorateListContainer } from "./list.js"

export class PageWriter {
  constructor({ output, request, warnings, decisions, metrics, needsVisualScan, refOf, limits, footnotes }) {
    Object.assign(this, { output, request, warnings, decisions, metrics, needsVisualScan, refOf, limits, footnotes })
    this.serializedPages = []
    this.pages = []
    this.committedSources = new WeakSet()
    this.placedFootnotes = new Set()
    this.pendingFootnotes = []
    this.pathClones = new WeakMap()
    this.pendingBreak = undefined
    this.items = 0
    this.addPage()
  }

  addPage({ blank = false } = {}) {
    if (this.page) this.serializeCurrent(true)
    if (this.serializedPages.length >= this.limits.maxPages) {
      throw new Error(`分页超过安全上限 ${this.limits.maxPages} 页`)
    }
    const page = document.createElement("section")
    page.className = "h2p-page"
    page.dataset.pageNumber = String(this.serializedPages.length + 1)
    page.dataset.pageSide = this.serializedPages.length % 2 === 0 ? "right" : "left"
    if (blank) {
      page.dataset.pageBlank = "true"
      page.classList.add("h2p-page-blank")
    }
    const pageContent = document.createElement("div")
    pageContent.className = "h2p-page-content"
    const content = document.createElement("div")
    content.className = "h2p-page-body"
    const footnoteArea = document.createElement("aside")
    footnoteArea.className = "h2p-footnotes"
    footnoteArea.setAttribute("aria-label", "脚注")
    pageContent.append(content, footnoteArea)
    page.append(pageContent)
    this.output.append(page)
    this.page = page
    this.metrics.pagesCreated += 1
    this.pageContent = pageContent
    this.content = content
    this.footnoteArea = footnoteArea
    this.pathClones = new WeakMap()
    this.items = 0
    const continuation = this.footnotes.placeContinuations(
      this.pendingFootnotes,
      this.footnoteArea,
      () => this.fitsFootnoteLayout()
    )
    this.pendingFootnotes = continuation.remaining
    if (continuation.placed.length > 0) {
      this.items = 1
      for (const id of new Set(continuation.placed)) {
        this.recordDecision({
          code: "FOOTNOTE_CONTINUED",
          sourceRef: "footnote-flow",
          page: Number(this.page.dataset.pageNumber),
          decision: "continue-footnote-body",
          footnoteId: id
        })
      }
    }
    if (continuation.stalled) {
      this.warnings.push(`脚注 ${continuation.stalled} 无法在空脚注区内拆分，已按原尺寸保留`)
    }
  }

  nextPage() {
    if (this.items === 0) return
    this.addPage()
  }

  requestBreak(value) {
    this.pendingBreak = value
  }

  beginElement(breakBefore, source) {
    const value = breakBefore ?? this.pendingBreak
    this.pendingBreak = undefined
    if (!value) return
    const side = ["right", "recto"].includes(value)
      ? "right"
      : ["left", "verso"].includes(value) ? "left" : undefined
    if (!side) {
      this.nextPage()
      return
    }
    if (this.items > 0) this.addPage()
    if (this.page.dataset.pageSide !== side) {
      this.page.dataset.pageBlank = "true"
      this.page.classList.add("h2p-page-blank")
      this.recordDecision({
        code: "FORCED_SIDE_BLANK",
        sourceRef: this.refOf(source),
        page: Number(this.page.dataset.pageNumber),
        decision: `insert-blank-for-${side}`
      })
      this.addPage()
    }
  }

  target(path, leaf) {
    let parent = this.content
    const created = []
    for (const source of path) {
      let clone = this.pathClones.get(source)
      if (!clone) {
        clone = source.cloneNode(false)
        if (this.serializedPages.length > 0) clone.removeAttribute("id")
        clone.dataset.h2pContainerFragment = ""
        clone.dataset.h2pSourceRef = this.refOf(source)
        decorateListContainer(source, clone, leaf, this.committedSources.has(source))
        parent.append(clone)
        this.pathClones.set(source, clone)
        created.push({ source, clone })
      }
      parent = clone
    }
    return { parent, created }
  }

  discardEmptyPath(created) {
    for (const { source, clone } of created.reverse()) {
      if (clone.childNodes.length > 0) break
      clone.remove()
      this.pathClones.delete(source)
    }
  }

  commitPath(path) {
    path.forEach((source) => this.committedSources.add(source))
  }

  startFootnoteStage(fragment) {
    return this.footnotes.startStage(
      this.footnoteArea,
      this.placedFootnotes,
      () => this.fitsFootnoteLayout(),
      fragment
    )
  }

  commitFootnotes(stage, source) {
    const result = stage.commit()
    this.pendingFootnotes.push(...result.continuations)
    for (const id of result.ids) {
      this.recordDecision({
        code: "FOOTNOTE_PLACED",
        sourceRef: this.refOf(source),
        page: Number(this.page.dataset.pageNumber),
        decision: "reserve-page-footnote-area",
        footnoteId: id
      })
    }
  }

  fitsFootnoteLayout() {
    this.metrics.geometryReads += 2
    const pageFits = this.pageContent.scrollHeight <= this.pageContent.clientHeight + 0.75
    const areaFits = this.footnoteArea.scrollHeight <= this.footnoteArea.clientHeight + 0.75
    return pageFits && areaFits
  }

  hasBlockFootnote(source) {
    return this.footnotes.hasBlockPolicy(source)
  }

  hasLineFootnote(source) {
    return this.footnotes.hasLinePolicy(source)
  }

  lineFootnoteOffsets(source) {
    return this.footnotes.linePolicyOffsets(source)
  }

  fitsCurrent(source, node) {
    const bodyFits = fitsPage(this.content, node, this.needsVisualScan(source), this.metrics)
    this.metrics.geometryReads += 1
    return bodyFits && this.pageContent.scrollHeight <= this.pageContent.clientHeight + 0.75
  }

  tryPlace(source, clone, path = []) {
    clone.dataset.h2pSourceRef = this.refOf(source)
    const targetPath = this.target(path, source)
    const target = targetPath.parent
    const mounted = wrapTransformed(source, clone, this.metrics)
    target.append(mounted.node)
    mounted.finalize()
    const footnoteStage = this.startFootnoteStage(mounted.node)
    if (footnoteStage.allowsCommit() && this.fitsCurrent(source, mounted.node)) {
      this.items += 1
      this.metrics.materializedFragments += 1
      this.commitPath(path)
      this.commitFootnotes(footnoteStage, source)
      return true
    }
    footnoteStage.dispose()
    mounted.node.remove()
    this.discardEmptyPath(targetPath.created)
    return false
  }

  canFit(source, clone, path = []) {
    const trial = this.startTrial(source, clone, path)
    const fits = trial.fits()
    trial.dispose()
    return fits
  }

  startTrial(source, clone, path = []) {
    clone.dataset.h2pSourceRef = this.refOf(source)
    const targetPath = this.target(path, source)
    const target = targetPath.parent
    const mounted = wrapTransformed(source, clone, this.metrics)
    target.append(mounted.node)
    const footnoteStage = this.startFootnoteStage(mounted.node)
    let active = true
    return {
      fits: () => {
        mounted.finalize()
        footnoteStage.sync(mounted.node)
        return footnoteStage.allowsCommit() && this.fitsCurrent(source, mounted.node)
      },
      refresh: () => footnoteStage.sync(mounted.node),
      commit: () => {
        if (!active) return
        active = false
        this.items += 1
        this.metrics.materializedFragments += 1
        this.commitPath(path)
        this.commitFootnotes(footnoteStage, source)
      },
      dispose: () => {
        if (!active) return
        active = false
        footnoteStage.dispose()
        mounted.node.remove()
        this.discardEmptyPath(targetPath.created)
      }
    }
  }

  forcePlace(source, clone, path = [], label = source.tagName.toLowerCase()) {
    clone.dataset.h2pSourceRef = this.refOf(source)
    const target = this.target(path, source).parent
    if (this.request.oversizeMode === "scale") {
      const ratio = scaleInto(clone, target, this.content, this.metrics)
      const footnoteStage = this.startFootnoteStage(clone)
      this.items += 1
      this.metrics.materializedFragments += 1
      this.commitPath(path)
      this.commitFootnotes(footnoteStage, source)
      this.warnings.push(`${label} 超出单页，已缩放至 ${(ratio * 100).toFixed(1)}%`)
      this.recordDecision({
        code: "OVERSIZE_SCALED",
        sourceRef: this.refOf(source),
        page: Number(this.page.dataset.pageNumber),
        decision: "scale",
        scale: Number(ratio.toFixed(4))
      })
      return
    }

    target.append(clone)
    const footnoteStage = this.startFootnoteStage(clone)
    this.items += 1
    this.metrics.materializedFragments += 1
    this.commitPath(path)
    this.commitFootnotes(footnoteStage, source)
    this.warnings.push(`${label} 超出单页，按原尺寸保留，页面可能溢出`)
    this.recordDecision({
      code: "OVERSIZE_OVERFLOW",
      sourceRef: this.refOf(source),
      page: Number(this.page.dataset.pageNumber),
      decision: "overflow"
    })
  }

  recordDecision(decision) {
    this.decisions.push(Object.freeze(decision))
  }

  removeEmptyTail() {
    if (this.serializedPages.length > 0 && this.items === 0 && this.page.dataset.pageBlank !== "true") {
      this.page.remove()
      const template = document.createElement("template")
      template.innerHTML = this.serializedPages.pop()
      this.page = template.content.firstElementChild
      this.page.classList.remove("h2p-page-complete")
      this.output.append(this.page)
      this.pageContent = this.page.querySelector(".h2p-page-content")
      this.content = this.page.querySelector(".h2p-page-body")
      this.footnoteArea = this.page.querySelector(".h2p-footnotes")
      this.items = 1
    }
  }

  serializeCurrent(complete) {
    if (complete) this.page.classList.add("h2p-page-complete")
    const html = this.page.outerHTML
    this.page.replaceChildren()
    this.page.remove()
    this.serializedPages.push(html)
    this.page = undefined
    this.pageContent = undefined
    this.content = undefined
    this.footnoteArea = undefined
  }

  async finalize() {
    const startedAt = performance.now()
    while (this.pendingFootnotes.length > 0) this.addPage()
    this.serializeCurrent(false)
    const template = document.createElement("template")
    template.innerHTML = this.serializedPages.join("")
    this.output.replaceChildren(template.content)
    this.pages = [...this.output.children]
    await Promise.allSettled([...this.output.querySelectorAll("img")].map((image) => image.decode()))
    this.metrics.materializeMs += performance.now() - startedAt
  }
}
