# AGENTS.md — Pageweft Engineering Charter

Applies to the entire repository and workspace (`docs/`). `CLAUDE.md` provides a fast reference for Claude Code; this charter defines architecture boundaries, invariants, and verification discipline for all coding agents and human contributors.

## 1. Public Entrypoints & Deep-Module Boundaries

Pageweft exposes four narrow, strongly typed entrypoints backed by a shared pagination kernel:

| Entrypoint | Source | Responsibility | Forbidden Dependencies |
| --- | --- | --- | --- |
| `pageweft` / `pageweft/browser` | `src/index.ts` | Host-browser `PaginatedView`, DOM page rendering, `PrintDocument` snapshot, `PaginationReport` | Zero Node built-ins, Puppeteer, `pdf-lib`, or HTTP calls |
| `pageweft/node` | `src/node.ts` | Headless Chromium preparation + pagination + `renderPdf()` returning `Uint8Array` & validated `PaginationReport` | Does not write output files or manage CLI exit codes |
| `pageweft/pdf` | `src/pdf.ts` | Browser-free `completePdf()` post-processor validating physical page geometry and writing hierarchical PDF outlines & logical `/PageLabels` via `pdf-lib` | Zero Puppeteer / Chromium launcher imports |
| `pageweft` CLI | `src/cli.ts` | Argument parsing, stdin/stdout/file I/O, trusted config loading, deterministic exit codes (`1` input, `2` prep/policy, `3` render) | Zero duplicated pagination or CSS logic |

## 2. Core Pagination Kernel (`src/browser/pagination/`)

All layout measurement and fragmentation happen inside real Chromium layout without third-party pagination libraries:

- **Page Geometry & `@page` Cascade (`page-rules.ts`, `page-selectors.ts`, `geometry.ts`, `print-media.ts`)**: Resolves `@page`, named pages (`page: wide`), `:first/:left/:right/:blank` pseudo-classes, per-page margins, and mixed paper sizes prior to block measurement, rewriting `print` media queries consistently across preview and export.
- **Fragmentation Engine (`paginator.ts`, `layout-run.ts`, `layout-element.ts`, `layout-fragment.ts`, `keep-together.ts`, `text.ts`, `list.ts`)**: Splits prose along grapheme boundaries, preserves heading-with-next-block affinity, continues ordered/unordered lists, and yields between batches to stay within interactive frame budgets.
- **Tables, Footnotes & Side-Notes (`table*.ts`, `cell-flow.ts`, `footnotes.ts`, `footnote-flow.ts`, `annotations.ts`)**: Clones minimal table row slices (avoiding $O(N^2)$ full-tbody deep copies), splits oversized rich-text cells and nested tables, continues multi-page footnotes, and lays out collision-free margin side-notes.
- **Convergent TOC & Section Numbering (`toc-source.ts`, `toc-pagination.ts`, `page-numbering.ts`)**: Iterates pagination until physical/logical page numbers stabilize (`maxPasses`, default `8`) under shared task deadlines, and computes `decimal`, `lower-roman`, `upper-roman`, and `cjk-ideographic` section labels.

## 3. Non-Negotiable Engineering Rules

1. **Test Through Public Entrypoints**: Unit tests (`test/*.test.ts`) and browser/Node acceptance suites (`test/*.acceptance.ts`) exercise public contracts (`PaginatedView`, `renderPdf`, `completePdf`, CLI) rather than brittle internal helpers.
2. **Never Silently Mask Malformed Reports or Oversize Failures**: Validate runtime `PaginationReport` payloads structurally (`REPORT_INVALID` on corruption); enforce `resourceMode: "error"` and `oversizeMode: "error"` / `minScale` deterministically.
3. **Cancellation & Superseded Render Safety**: Calling `view.render()` while a render is in flight must reject the older promise with `PaginatedViewSupersededError` (`RENDER_SUPERSEDED`) while preserving the last successful preview DOM on error or abort.
4. **Strict TypeScript & Zero Implicit `any`**: Maintain `tsconfig.json` strictness, explicit error classes inheriting `PageweftError` (`code`, `phase`, `cause`), and `pnpm@10` workspace lockfile hygiene.

## 4. Verification Protocol

- Run `pnpm run typecheck && pnpm test && pnpm run build` on every code change.
- When modifying pagination, CSS `@page`, tables, footnotes, TOC, or snapshot preparation, also run the targeted `test/*.acceptance.ts` file via `node --import tsx --test <file>`.
- When modifying public exports or `package.json`, run `pnpm run test:package` to verify real tarball installation in an isolated consumer directory.
