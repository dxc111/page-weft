// TypeScript source; bundled for the browser runtime.
import type { RenderRequest } from "../../contract.js"
import type { FootnoteContinuation } from "./footnote-flow.js"
import { AnnotationPage, type Annotations } from "./annotations.js"
import { type FootnoteRegistry } from "./footnotes.js"
import { fitsPage, fitsWidth, scaleInto, skipsOversize, wrapScaled, wrapTransformed, wrapVisualFloat } from "./geometry.js"
import { decorateListContainer } from "./list.js"
import { decorateLayoutContainer, layoutPlan, resizeLayoutFragment, type LayoutPlan } from "./layout-fragment.js"
import type { PaginationMetrics } from "./metrics.js"
import type { LayoutElement } from "./layout-element.js"
import type { Snapshot } from "./source.js"
import { PageweftError } from "../../errors.js"
import type { ExtensionHost, FragmentContext } from "./extensions.js"

import type { PageLayout, PaginationDecision } from "../../pagination-report.js"
import type { PageRules } from "./page-rules.js"
import { warn, type RenderUpdates } from "../render-updates.js"
export type { PaginationDecision } from "../../pagination-report.js"

type PageWriterOptions = Readonly<{
  output: HTMLElement
  request: RenderRequest
  warnings: string[]
  decisions: PaginationDecision[]
  metrics: PaginationMetrics
  needsVisualScan: (source: LayoutElement) => boolean
  refOf: (source: LayoutElement) => string
  styleOf: Snapshot["styleOf"]
  limits: Readonly<{ maxPages: number; maxOperations: number; maxLayoutMs: number }>
  footnotes: FootnoteRegistry
  annotations: Annotations
  pageRules: PageRules
  source: HTMLElement
  initialPageName: string
  extensions: ExtensionHost
  events?: RenderUpdates
}>

type PathClone = { source: HTMLElement; clone: HTMLElement; parent: HTMLElement }
type FootnoteStage = ReturnType<FootnoteRegistry["startStage"]>

export class PageWriter {
  readonly output: HTMLElement
  readonly request: RenderRequest
  readonly warnings: string[]
  readonly decisions: PaginationDecision[]
  readonly metrics: PaginationMetrics
  readonly needsVisualScan: (source: LayoutElement) => boolean
  readonly refOf: (source: LayoutElement) => string
  readonly styleOf: Snapshot["styleOf"]
  readonly limits: PageWriterOptions["limits"]
  readonly footnotes: FootnoteRegistry
  readonly annotations: Annotations
  annotationPage: AnnotationPage | undefined
  readonly serializedPages: string[]
  pages: HTMLElement[]
  readonly committedSources: WeakSet<HTMLElement>
  readonly placedFootnotes: Set<string>
  pendingFootnotes: FootnoteContinuation[]
  pathClones: Map<HTMLElement, HTMLElement>
  pendingBreak: string | undefined
  items: number
  page!: HTMLElement
  pageContent!: HTMLElement
  content!: HTMLElement
  footnoteArea!: HTMLElement
  readonly pageRules: PageRules
  readonly source: HTMLElement
  readonly extensions: ExtensionHost
  readonly events: RenderUpdates | undefined
  readonly pageLayouts: PageLayout[] = []
  pageName: string
  private readonly transformed = new Map<LayoutElement, () => void>()
  private readonly layoutPlans = new WeakMap<HTMLElement, Map<string, LayoutPlan | undefined>>()

  constructor(options: PageWriterOptions) {
    const { output, request, warnings, decisions, metrics, needsVisualScan, refOf, styleOf, limits, footnotes } = options
    this.output = output
    this.request = request
    this.warnings = warnings
    this.decisions = decisions
    this.metrics = metrics
    this.needsVisualScan = needsVisualScan
    this.refOf = refOf
    this.styleOf = styleOf
    this.limits = limits
    this.footnotes = footnotes
    this.annotations = options.annotations
    this.pageRules = options.pageRules
    this.source = options.source
    this.extensions = options.extensions
    this.events = options.events
    this.pageName = options.initialPageName
    this.serializedPages = []
    this.pages = []
    this.committedSources = new WeakSet()
    this.placedFootnotes = new Set()
    this.pendingFootnotes = []
    this.pathClones = new Map()
    this.pendingBreak = undefined
    this.items = 0
    this.addPage()
  }

  layoutPage() {
    const number = Number(this.page.dataset.pageNumber)
    const { width, height, margins, printName, background, footnoteCss } = this.pageRules.forPage(this.pageName, number, this.page.dataset.pageBlank === "true")
    this.page.dataset.pageName = this.pageName
    this.page.style.setProperty("page", printName, "important")
    const contentWidth = width - margins.left - margins.right
    const values = { width, height, "content-width": contentWidth, "content-height": height - margins.top - margins.bottom,
      "margin-top": margins.top, "margin-right": margins.right, "margin-bottom": margins.bottom, "margin-left": margins.left }
    for (const [name, value] of Object.entries(values)) this.page.style.setProperty(`--h2p-${name}`, `${value}mm`)
    this.page.style.setProperty("--h2p-background", background)
    this.page.querySelector<HTMLElement>(".h2p-footnotes")!.style.cssText = footnoteCss
    this.source.style.setProperty("width", `${this.annotations.bodyWidth(contentWidth, this.page.classList.contains("h2p-page-annotated"))}mm`, "important")
    if (this.annotations.enabled) {
      this.page.style.setProperty("--h2p-annotation-width", `${this.annotations.widthMm}mm`)
      this.page.style.setProperty("--h2p-annotation-gap", `${this.annotations.gapMm}mm`)
    }
    this.pageLayouts[number - 1] = { page: number, name: this.pageName, width, height, margins }
  }

  addPage({ blank = false, name = this.pageName }: Readonly<{ blank?: boolean; name?: string }> = {}) {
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
    let annotationArea: HTMLElement | undefined
    if (this.annotations.enabled) {
      const reserve = !blank && (this.annotations.reserveEmptyColumn || this.annotations.pending.length > 0)
      page.classList.toggle("h2p-page-annotated", reserve)
      if (this.request.annotations?.layout === "padding") pageContent.append(content, footnoteArea)
      else {
        const main = document.createElement("div")
        main.className = "h2p-main-flow"
        main.append(content, footnoteArea)
        pageContent.append(main)
      }
      annotationArea = document.createElement("aside")
      annotationArea.className = "h2p-annotations"
      annotationArea.classList.add(...(this.request.annotations?.className ?? "").split(/[\t\n\f\r ]+/).filter(Boolean))
      annotationArea.hidden = !reserve
      annotationArea.setAttribute("aria-label", "批注")
      pageContent.append(annotationArea)
    } else pageContent.append(content, footnoteArea)
    page.append(pageContent)
    this.output.append(page)
    this.page = page
    this.pageName = name
    this.layoutPage()
    this.metrics.pagesCreated += 1
    this.pageContent = pageContent
    this.content = content
    this.footnoteArea = footnoteArea
    this.pathClones = new Map()
    this.transformed.clear()
    this.items = 0
    this.annotationPage = undefined
    if (blank) return
    if (annotationArea) {
      this.annotationPage = new AnnotationPage(this.annotations, annotationArea, content,
        Number(page.dataset.pageNumber), this.metrics, this.warnings)
      this.annotationPage.layout()
      if (this.annotationPage.hasContent) this.items = 1
    }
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
      this.warn("FOOTNOTE_OVERFLOW", `脚注 ${continuation.stalled} 无法在空脚注区内拆分，已按原尺寸保留`)
    }
  }

  nextPage() {
    if (this.items === 0) return
    this.addPage()
  }

  requestBreak(value: string) {
    this.pendingBreak = value
  }

  beginElement(breakBefore: string | undefined, source: LayoutElement, name: string, blankName: string) {
    const value = breakBefore ?? this.pendingBreak
    this.pendingBreak = undefined
    const changed = name !== this.pageName
    if (!value && !changed) return
    const side = ["right", "recto"].includes(value ?? "")
      ? "right"
      : ["left", "verso"].includes(value ?? "") ? "left" : undefined
    const number = Number(this.page.dataset.pageNumber) + (this.items > 0 ? 1 : 0)
    const blank = !!side && (number % 2 === 1 ? "right" : "left") !== side
    // Choose blank geometry before placing continuations; blanks belong to the enclosing flow.
    const nextName = blank ? blankName : name
    if (this.items > 0) this.addPage({ name: nextName, blank })
    else {
      this.pageName = nextName
      if (blank) {
        this.page.dataset.pageBlank = "true"
        this.page.classList.add("h2p-page-blank")
        this.page.classList.remove("h2p-page-annotated")
        if (this.annotationPage) this.annotationPage.area.hidden = true
        this.annotationPage = undefined
      }
      this.layoutPage()
    }
    if (blank) {
      this.recordDecision({
        code: "FORCED_SIDE_BLANK",
        sourceRef: this.refOf(source),
        page: Number(this.page.dataset.pageNumber),
        decision: `insert-blank-for-${side}`
      })
      this.addPage({ name })
    }
  }

  target(path: ReadonlyArray<HTMLElement>, leaf: LayoutElement) {
    let parent = this.content
    const created: PathClone[] = []
    for (const source of path) {
      let clone = this.pathClones.get(source)
      if (!clone) {
        clone = source.cloneNode(false) as HTMLElement
        if (this.committedSources.has(source)) clone.removeAttribute("id")
        clone.dataset.h2pContainerFragment = this.committedSources.has(source) ? "continuation" : "start"
        clone.dataset.h2pDecoration = this.styleOf(source).boxDecorationBreak
        clone.dataset.h2pSourceRef = this.refOf(source)
        decorateListContainer(source, clone, leaf, this.committedSources.has(source))
        if (this.styleOf(source).display === "grid") decorateLayoutContainer(source, clone)
        this.pathClones.set(source, clone)
        created.push({ source, clone, parent })
      }
      parent = clone
    }
    // Resolve source styles before mounting any ancestor invalidates layout.
    for (const mount of created) mount.parent.append(mount.clone)
    return { parent, created }
  }

  discardEmptyPath(created: PathClone[]) {
    for (const { source, clone } of created.reverse()) {
      if (clone.childNodes.length > 0) break
      clone.remove()
      this.pathClones.delete(source)
    }
  }

  commitPath(path: ReadonlyArray<HTMLElement>) {
    path.forEach((source) => this.committedSources.add(source))
  }

  startFootnoteStage(fragment: LayoutElement) {
    return this.footnotes.startStage(
      this.footnoteArea,
      this.placedFootnotes,
      () => this.fitsFootnoteLayout(),
      fragment
    )
  }

  commitFootnotes(stage: FootnoteStage, source: LayoutElement) {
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
    this.metrics.geometryReads += 3
    const pageFits = this.pageContent.scrollHeight <= this.pageContent.clientHeight + 1
    // Integer scroll/client dimensions can differ by one pixel for fractional
    // line heights. Rejecting that rounding prevents even one grapheme fitting.
    const areaFits = this.footnoteArea.scrollHeight <= this.footnoteArea.clientHeight + 1
    // Flex can shrink the body underneath its text without growing the outer
    // page. Footnote reservation must check that region as well as the page.
    const bodyFits = this.content.scrollHeight <= this.content.clientHeight + 1
    return pageFits && areaFits && bodyFits
  }

  hasBlockFootnote(source: LayoutElement) {
    return this.footnotes.hasBlockPolicy(source)
  }

  hasLineAttachment(source: LayoutElement) {
    return this.footnotes.hasLinePolicy(source) || this.annotations.hasAnchor(source)
  }

  lineAttachmentOffsets(source: HTMLElement) {
    return [...new Set([...this.footnotes.linePolicyOffsets(source), ...this.annotations.offsets(source)])].sort((a, b) => a - b)
  }

  bodyWidthFor(fragment: Element, nextPage = false) {
    const number = Number(this.page.dataset.pageNumber) + (nextPage ? 1 : 0)
    const page = this.pageRules.forPage(this.pageName, number, false)
    const empty = this.annotations.reserveEmptyColumnFor(fragment) &&
      (nextPage || this.annotations.reserveEmptyColumnFor(this.content))
    const reserve = empty || (nextPage
      ? this.annotationPage?.needsColumnAfter(fragment)
      : this.annotationPage?.needsColumn || this.annotations.visibleIds(fragment).length > 0)
    return this.annotations.bodyWidth(page.width - page.margins.left - page.margins.right, !!reserve)
  }

  fitsCurrent(source: LayoutElement, node: LayoutElement) {
    // A new annotation column can resize tables already committed on this page.
    if (this.request.minScale && [...this.content.querySelectorAll<HTMLElement>(".h2p-scale-slot")]
      .some(slot => Number(slot.dataset.h2pScale) < this.request.minScale!)) return false
    const bodyFits = fitsPage(this.content, node, this.needsVisualScan(source), this.metrics)
    this.metrics.geometryReads += 1
    return bodyFits && this.pageContent.scrollHeight <= this.pageContent.clientHeight + 1 &&
      (this.annotations.reserveEmptyColumnFor(this.content) || !this.annotations.enabled ||
        fitsWidth(this.footnoteArea, this.metrics) && this.fitsFootnoteLayout() && fitsPage(this.content, this.content, true, this.metrics))
  }

  private syncAnnotationColumn() {
    if (!this.annotationPage) return
    const reserve = this.annotations.reserveEmptyColumnFor(this.content) || this.annotationPage.needsColumn
    if (reserve === this.page.classList.contains("h2p-page-annotated")) return
    this.page.classList.toggle("h2p-page-annotated", reserve)
    this.annotationPage.area.hidden = !reserve
    this.layoutPage()
    for (const [source, clone] of this.pathClones) {
      if (this.styleOf(source).display === "grid") decorateLayoutContainer(source, clone)
    }
    for (const finalize of this.transformed.values()) finalize()
  }

  layoutPlan(source: HTMLElement) {
    if (this.annotations.contextualStyles) return layoutPlan(source)
    // The prepared source and styles are immutable; pagination only changes its available width.
    const box = source.getBoundingClientRect()
    this.metrics.geometryReads++
    const key = `${this.source.style.width}:${box.width}:${box.height}`
    let plans = this.layoutPlans.get(source)
    if (!plans) { plans = new Map(); this.layoutPlans.set(source, plans) }
    if (!plans.has(key)) plans.set(key, layoutPlan(source))
    return plans.get(key)
  }

  private resizeLayoutFragment(source: LayoutElement, clone: LayoutElement) {
    if (!(source instanceof HTMLElement) || !(clone instanceof HTMLElement) ||
      !clone.dataset.h2pLayout || clone.children.length === 0) return true
    // Reapply even a cached plan: failed trials can leave frozen dimensions on surviving nodes.
    return resizeLayoutFragment(this.layoutPlan(source), clone)
  }

  tryPlace(source: LayoutElement, clone: LayoutElement, path: ReadonlyArray<HTMLElement> = []) {
    const trial = this.startTrial(source, clone, path)
    try {
      if (!trial.fits()) return false
      trial.commit()
      return true
    } finally { trial.dispose() }
  }

  canFit(source: LayoutElement, clone: LayoutElement, path: ReadonlyArray<HTMLElement> = []) {
    const trial = this.startTrial(source, clone, path)
    try { return trial.fits() }
    finally { trial.dispose() }
  }

  private fragmentContext(source: LayoutElement, fragment: LayoutElement, measure: () => void): FragmentContext {
    return {
      source, fragment, container: this.content, page: Number(this.page.dataset.pageNumber),
      measure: () => {
        measure()
        this.metrics.geometryReads += 2
        return { available: this.content.getBoundingClientRect(), bounds: fragment.getBoundingClientRect() }
      }
    }
  }

  startTrial(source: LayoutElement, clone: LayoutElement, path: ReadonlyArray<HTMLElement> = []) {
    clone.dataset.h2pSourceRef = this.refOf(source)
    let mounted = this.needsVisualScan(source) && ["left", "right"].includes(getComputedStyle(source).cssFloat)
      ? wrapVisualFloat(source, clone, this.metrics)
      : this.styleOf(source).transform === "none"
      ? { node: clone, finalize() {} }
      : wrapTransformed(source, clone, this.metrics)
    const targetPath = this.target(path, source)
    const target = targetPath.parent
    target.append(mounted.node)
    if (mounted.node !== clone) this.transformed.set(mounted.node, mounted.finalize)
    let footnoteStage: FootnoteStage | undefined
    let active = true
    let dirty = true
    let layoutCompatible = true
    let widthScale = 1
    const context = this.fragmentContext(source, clone, () => {
      mounted.finalize()
      footnoteStage!.sync(mounted.node)
    })
    const sync = () => {
      if (!dirty) return
      this.syncAnnotationColumn()
      layoutCompatible = this.resizeLayoutFragment(source, clone)
      if (source instanceof HTMLTableElement && mounted.node === clone && this.request.oversizeMode === "scale" && !skipsOversize(source)) {
        const area = this.content.getBoundingClientRect(), bounds = target.getBoundingClientRect()
        this.metrics.geometryReads += 3
        const available = Math.min(target.clientWidth, area.right - bounds.left)
        if (Math.max(clone.getBoundingClientRect().width, clone.scrollWidth) > available + 1) {
          // Fit width before choosing a row break; a wide but short row is not a full page.
          const scaled = wrapScaled(clone, target, this.content, this.metrics)
          mounted = { node: scaled.node, finalize: () => { widthScale = scaled.resize(true) } }
          this.transformed.set(mounted.node, mounted.finalize)
        }
      }
      mounted.finalize()
      if (footnoteStage) footnoteStage.sync(mounted.node)
      else footnoteStage = this.startFootnoteStage(mounted.node)
      if (this.extensions.hasFragmentHooks) {
        this.extensions.prepareFragment(context)
        context.measure()
      }
      dirty = false
    }
    return {
      get layoutCompatible() { sync(); return layoutCompatible },
      update: (change: () => void) => {
        dirty = true
        change()
      },
      fits: (complete = true) => {
        // Other active trials can change the shared page's footnote reservation.
        dirty = true
        sync()
        return widthScale >= (this.request.minScale ?? 0) && footnoteStage!.allowsCommit() &&
          this.fitsCurrent(source, mounted.node) && (this.annotationPage?.layout() ?? true) &&
          (!complete || this.extensions.acceptFragment(context))
      },
      commit: () => {
        if (!active) return
        sync()
        active = false
        this.items += 1
        this.metrics.materializedFragments += 1
        this.commitPath(path)
        this.commitFootnotes(footnoteStage!, source)
        if (widthScale < 1) {
          this.warn("TABLE_WIDTH_SCALED", `table 超出正文宽度，已缩放至 ${(widthScale * 100).toFixed(1)}%`, source)
          this.recordDecision({ code: "OVERSIZE_SCALED", sourceRef: this.refOf(source),
            page: Number(this.page.dataset.pageNumber), decision: "scale", scale: Number(widthScale.toFixed(4)) })
        }
      },
      dispose: () => {
        if (!active) return
        active = false
        footnoteStage?.dispose()
        mounted.node.remove()
        this.transformed.delete(mounted.node)
        this.discardEmptyPath(targetPath.created)
        this.syncAnnotationColumn()
        this.annotationPage?.layout()
      }
    }
  }

  forcePlace(
    source: LayoutElement,
    clone: LayoutElement,
    path: ReadonlyArray<HTMLElement> = [],
    label = source.tagName.toLowerCase()
  ) {
    clone.dataset.h2pSourceRef = this.refOf(source)
    const target = this.target(path, source).parent
    if (this.request.oversizeMode === "error") {
      throw new PageweftError("CONTENT_OVERSIZE", "layout", `${label} (${this.refOf(source)}) 超出单页；请拆分内容或明确允许缩放`)
    }
    target.append(clone)
    this.syncAnnotationColumn()
    this.resizeLayoutFragment(source, clone)
    let footnoteStage = this.extensions.hasFragmentHooks ? this.startFootnoteStage(clone) : undefined
    const context = this.fragmentContext(source, clone, () => footnoteStage?.sync(clone))
    if (this.extensions.hasFragmentHooks) {
      this.extensions.prepareFragment(context)
      context.measure()
    }
    if (this.request.oversizeMode === "scale" && !skipsOversize(source)) {
      const ratio = scaleInto(clone, target, this.content, this.metrics)
      if (ratio < (this.request.minScale ?? 0)) {
        throw new PageweftError("CONTENT_OVERSIZE", "layout", `${label} (${this.refOf(source)}) 需要缩放至 ${(ratio * 100).toFixed(1)}%，低于 minScale ${this.request.minScale}`)
      }
      footnoteStage ??= this.startFootnoteStage(clone)
      if (this.extensions.hasFragmentHooks) context.measure()
      if (!this.extensions.acceptFragment(context)) {
        throw new PageweftError("CONTENT_OVERSIZE", "layout", `扩展拒绝超限片段 ${this.refOf(source)}`)
      }
      this.requireAnnotationsFit()
      this.items += 1
      this.metrics.materializedFragments += 1
      this.commitPath(path)
      this.commitFootnotes(footnoteStage, source)
      this.warn("OVERSIZE_SCALED", `${label} 超出单页，已缩放至 ${(ratio * 100).toFixed(1)}%`, source)
      this.recordDecision({
        code: "OVERSIZE_SCALED",
        sourceRef: this.refOf(source),
        page: Number(this.page.dataset.pageNumber),
        decision: "scale",
        scale: Number(ratio.toFixed(4))
      })
      return
    }

    if (!this.extensions.acceptFragment(context)) {
      throw new PageweftError("CONTENT_OVERSIZE", "layout", `扩展拒绝超限片段 ${this.refOf(source)}`)
    }
    footnoteStage ??= this.startFootnoteStage(clone)
    this.requireAnnotationsFit()
    this.items += 1
    this.metrics.materializedFragments += 1
    this.commitPath(path)
    this.commitFootnotes(footnoteStage, source)
    this.warn("OVERSIZE_OVERFLOW", `${label} 超出单页，按原尺寸保留，页面可能溢出`, source)
    this.recordDecision({
      code: "OVERSIZE_OVERFLOW",
      sourceRef: this.refOf(source),
      page: Number(this.page.dataset.pageNumber),
      decision: "overflow"
    })
  }

  recordDecision(decision: PaginationDecision) {
    this.decisions.push(Object.freeze(decision))
  }

  warn(code: string, message: string, source?: LayoutElement) {
    warn(this.warnings, this.events, code, message, { page: Number(this.page.dataset.pageNumber),
      ...(source ? { sourceRef: this.refOf(source) } : {}) })
  }

  private requireAnnotationsFit() {
    if (this.annotationPage && !this.annotationPage.layout()) {
      throw new PageweftError("CONTENT_OVERSIZE", "layout", "正文锚点与批注首段无法同页排入；请拆分正文或批注")
    }
  }

  removeEmptyTail() {
    if (this.serializedPages.length > 0 && this.items === 0 && this.page.dataset.pageBlank !== "true") {
      this.page.remove()
      const template = document.createElement("template")
      template.innerHTML = this.serializedPages.pop()!
      this.page = template.content.firstElementChild as HTMLElement
      this.page.classList.remove("h2p-page-complete")
      this.output.append(this.page)
      this.pageContent = this.page.querySelector<HTMLElement>(".h2p-page-content")!
      this.content = this.page.querySelector<HTMLElement>(".h2p-page-body")!
      this.footnoteArea = this.page.querySelector<HTMLElement>(".h2p-footnotes")!
      this.pageName = this.page.dataset.pageName ?? ""
      this.annotationPage = undefined
      this.layoutPage()
      this.items = 1
    }
  }

  serializeCurrent(complete: boolean) {
    this.annotationPage?.seal()
    if (complete) this.page.classList.add("h2p-page-complete")
    const html = this.page.outerHTML
    this.page.replaceChildren()
    this.page.remove()
    this.serializedPages.push(html)
  }

  *continuationSteps(): Generator<void, boolean, void> {
    this.removeEmptyTail()
    this.annotationPage?.seal()
    while (this.pendingFootnotes.length > 0 || this.annotations.pending.length > 0) {
      this.addPage()
      this.annotationPage?.seal()
      yield
    }
    return true
  }

  async finalize() {
    const startedAt = performance.now()
    this.serializeCurrent(false)
    const template = document.createElement("template")
    template.innerHTML = this.serializedPages.join("")
    this.output.replaceChildren(template.content)
    this.pages = [...this.output.children]
      .filter((page): page is HTMLElement => page instanceof HTMLElement)
    this.pageLayouts.length = this.pages.length
    for (const id of this.annotations.records.keys()) {
      if (!this.annotations.placed.has(id)) this.warn("ANNOTATION_NOT_PLACED", `批注 ${id} 没有可见正文锚点，未显示在右栏`)
    }
    const sheetStyle = document.createElement("style")
    sheetStyle.dataset.pageweftSheets = ""
    sheetStyle.textContent = this.pageRules.printCss()
    document.head.append(sheetStyle)
    const containers = new Map<string, HTMLElement[]>()
    for (const fragment of this.output.querySelectorAll<HTMLElement>("[data-h2p-container-fragment]")) {
      const ref = fragment.dataset.h2pSourceRef ?? "source-unknown"
      const group = containers.get(ref) ?? []
      group.push(fragment)
      containers.set(ref, group)
    }
    for (const group of containers.values()) {
      group.forEach((fragment, index) => {
        fragment.dataset.h2pContainerFragment = group.length === 1
          ? "only"
          : index === 0 ? "first" : index === group.length - 1 ? "last" : "middle"
      })
    }
    await Promise.allSettled([...this.output.querySelectorAll<HTMLImageElement>("img")]
      .filter((image) => image.getClientRects().length > 0)
      .map((image) => image.decode()))
    this.metrics.materializeMs += performance.now() - startedAt
  }
}
