import type { TocEntry } from "./toc.js"
import type { PageLabel } from "./page-numbering.js"

export type PrintTarget = Readonly<{ id: string; page: number; xMm: number; yMm: number }>

/** Serializable across Electron IPC. Print html directly; do not paginate it again. */
export type PrintDocument = Readonly<{
  html: string
  pageCount: number
  widthMm: number
  heightMm: number
  /** Physical sheet sizes in page order; omitted by older, uniform-size producers. */
  pageSizes?: ReadonlyArray<Readonly<{ widthMm: number; heightMm: number }>>
  outline: ReadonlyArray<TocEntry>
  targets: ReadonlyArray<PrintTarget>
  pageLabels?: ReadonlyArray<PageLabel>
}>
