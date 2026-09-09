/** Directory entries use physical, one-based PDF page numbers. */
export type TocEntry = Readonly<{
  id: string
  title: string
  level: number
  page: number
  pageLabel: string
  children: ReadonlyArray<TocEntry>
}>

export type OutlineOptions = Readonly<{
  /** Defaults to h1–h6 for outline-only output. */
  selector?: string
  /** Optional source attributes for project titles and numeric hierarchy levels. */
  titleAttribute?: string
  levelAttribute?: string
}>

export type TocOptions = OutlineOptions & Readonly<{
  /** Heading selector for automatic directories; defaults to h1,h2,h3. */
  selector?: string
  title?: string
  /** Existing directory container. An empty container is populated automatically. */
  container?: string
  /** Maximum full pagination passes, including the initial pass; defaults to 8. */
  maxPasses?: number
}>

export type TocReport = Readonly<{ entries: ReadonlyArray<TocEntry>; passes: number }>

export class TocError extends PageweftError {
  declare readonly code: "TOC_INVALID_INPUT" | "TOC_MISSING_TARGET" | "TOC_NOT_CONVERGED"
  constructor(code: TocError["code"], message: string) {
    super(code, "layout", `${code}: ${message}`)
    this.name = "TocError"
  }
}

/** Restore the public error type after crossing an iframe or CDP boundary. */
export const restoreTocError = (error: unknown): unknown => {
  if (error instanceof TocError || !error || typeof error !== "object" ||
    !("name" in error) || error.name !== "TocError" || !("message" in error) || typeof error.message !== "string") return error
  const match = /^(TOC_INVALID_INPUT|TOC_MISSING_TARGET|TOC_NOT_CONVERGED): ([\s\S]*)$/.exec(error.message)
  if (!match) return error
  const restored = new TocError(match[1] as TocError["code"], match[2]!)
  restored.cause = error
  return restored
}

export const flattenToc = (entries: ReadonlyArray<TocEntry>): TocEntry[] =>
  entries.flatMap((entry) => [entry, ...flattenToc(entry.children)])
import { PageweftError } from "./errors.js"
