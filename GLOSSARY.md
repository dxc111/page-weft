# GLOSSARY.md — Pageweft Domain Language

Authoritative ubiquitous language shared across TypeScript contracts (`src/`), browser/headless adapters, tests, and ADRs (expanding [`CONTEXT.md`](./CONTEXT.md)).

| Term | Definition | Avoid |
| --- | --- | --- |
| **Source Document** | Caller-supplied HTML string, `Element`, or `DocumentFragment` together with request CSS, base resource context, and optional script preparation settings. | template, raw page |
| **Stable Snapshot** | Inert, script-free document representation produced after optional one-shot script preparation (`load` or `html2pdf:ready`), with `<script>`, `<iframe>`, event attributes, and executable URLs stripped and canvas/form states frozen. | DOM clone, raw HTML |
| **Host Browser Preview** | Interactive paginated DOM rendered directly inside an isolated iframe in the caller's browser via `PaginatedView`, requiring zero Node or HTTP servers. | PDF preview, server preview |
| **Headless PDF** | PDF byte buffer (`Uint8Array`) and validated `PaginationReport` produced by `renderPdf()` in Node via `puppeteer-core` over the same `Stable Snapshot` and pagination kernel. | browser preview |
| **Print Document** | Serializable, post-pagination artifact (`PaginatedViewResult.printDocument`) containing frozen per-page HTML/CSS, per-page physical dimensions (`pageSizes`), logical `pageLabels`, and outline coordinates so a desktop host can print directly without re-paginating. | Source Document |
| **Physical Page** | A 1-based sheet in reading order (`1..pageCount`), including cover, TOC, and blank `:left/:right` padding sheets, independent of logical numbering resets. | logical page, content box |
| **Page Label** | Reader-facing numbering string on a `Physical Page` (`i`, `ii`, `1`, `A-1`, `一`), governed by `numbering` and `sections` (`null` / `""` on unnumbered front matter). | physical page index |
| **Failure Policy** | Caller-owned function receiving structured preparation or resource failures and returning a bounded declarative decision (`abort`, `continue`, `keep`, `skip`, or `replace`). | global error hook |
| **Fallback Fragment** | Single-pass, script-free HTML/CSS replacement returned by `Failure Policy` (`action: "replace"`) for a failed `sourceRef` node. | error widget |
| **Convergent TOC** | Multi-pass pagination loop (`maxPasses`) that backfills resolved `Page Label` / physical page targets into the Table of Contents until page breaks reach a fixed point under the shared task deadline. | CSS target-counter polyfill |
