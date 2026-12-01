---
status: accepted
---

# ADR 0002: Convergent Multi-Pass TOC and Frozen `PrintDocument` Seam

## Context

1. **Table of Contents Page-Number Drift**: Long multi-page tables of contents push body headings onto later pages once inserted. Standard browser engines still lack cross-browser CSS `target-counter()` / `leader()` print support, while single-pass placeholder estimation drifts whenever a TOC wraps onto an extra page or section numbering restarts (`i, ii` → `1, 2` → `A-1`).
2. **Double Pagination in Desktop Apps**: Desktop WebView / Electron applications show an interactive print preview before exporting PDF. Running a second headless browser or re-paginating from source during export doubles latency and risks layout divergence between what the user previewed and what lands in the PDF.

## Decision

1. **Bounded Fixed-Point TOC Convergence**: Generate or hydrate the TOC inside the pagination loop (`maxPasses = 8` by default, configurable `1..20`), resolving each heading's `Physical Page` and section-aware `Page Label` on each pass until all target pages and total page count stabilize. Share the overall `RenderTask` timeout and operation budget across passes, failing explicitly with `TOC_NOT_CONVERGED` on oscillation rather than returning stale page numbers.
2. **Serializable `PrintDocument` + Browser-Free `completePdf()`**: Emit a self-contained `PrintDocument` from `PaginatedView.render()` carrying frozen paginated HTML/CSS, per-page `{ widthMm, heightMm }` geometry, logical `pageLabels`, and bookmark coordinates. Expose `completePdf(pdfBytes, printDocument, metadata)` under `pageweft/pdf` (depending only on `pdf-lib`, never `puppeteer-core`) to verify physical page dimensions/counts and write native PDF outlines and `/PageLabels` into host-printed PDF bytes.

## Consequences

- **Positive**: 100% WYSIWYG parity between interactive preview, TOC links, footer labels, and exported PDF bookmarks; desktop hosts eliminate redundant pagination passes; oscillated or broken TOC anchors fail deterministically with typed `TocError` diagnostics.
- **Trade-offs**: Multi-pass TOC documents execute 2–3 layout passes in the typical case (bounded by `maxPasses`), and host applications printing mixed paper sizes must run a Chromium print backend capable of honoring per-page `@page` sizes (verified on Chromium 152+; validated by `completePdf()`).
