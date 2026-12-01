# Pageweft

[![CI](https://github.com/dxc111/page-weft/actions/workflows/ci.yml/badge.svg)](https://github.com/dxc111/page-weft/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178c6?logo=typescript)](./tsconfig.json)
[![Node](https://img.shields.io/badge/Node.js-%3E%3D20-339933?logo=nodedotjs)](./package.json)

**English** | [简体中文](./README.zh-CN.md)

> **Weave HTML & CSS into paginated browser previews and print-ready PDFs.**

**Pageweft** is a local-first, zero-third-party-pagination-library TypeScript engine for **HTML/CSS document typesetting, interactive browser preview, and headless PDF export**. Built directly on Chromium's layout engine with an Effect-powered task lifecycle, Pageweft shares one deterministic pagination kernel across in-browser `PaginatedView`, headless Node `renderPdf`, desktop `PrintDocument` + `completePdf` post-processing, and the `pageweft` CLI.

Named from *Page* + *Weft* (weaving prose, tables, figures, and footnotes into pages), it forms a bidirectional document-engineering pair with [**Unweft**](https://github.com/dxc111/unweft) (pure-Rust & WASM PDF-to-reflowable-HTML parser).

---

## Highlights

- **Isomorphic Pagination Kernel, Zero Pagination Dependencies**: No Paged.js or Vivliostyle runtime—purpose-built fragmentation engine handling grapheme-safe prose splitting, heading keep-with-next, list continuation, multi-page table row & oversized rich-cell splitting, footnote continuation, and positioned margin side-notes.
- **Interactive Frame-Budgeted Speed**: Incrementally yields during long document runs. Benchmarked in Chromium on real workloads: **10 pages in ~3 ms**, **100 pages in ~25.4 ms**, and **500 pages (80,000 DOM nodes) in ~498.2 ms** with single-batch main-thread work **≤ 12.4 ms** (`< 16.6 ms` 60fps frame budget, `~16.1 MB` JS heap, zero page overflow).
- **CSS `@page` Named Pages & Mixed Paper Geometry**: Supports `@page`, named pages (`page: wide`), `:first/:left/:right/:blank` selectors, per-page margins, and mixed portrait/landscape paper sizes in a single document.
- **Convergent Multi-Pass TOC, Section Numbering & Native PDF Outlines**: Automatically resolves front-matter Roman numerals (`i, ii`), chapter restarts (`1, 2`), and prefixed appendices (`A-1`) across footers, multi-page Tables of Contents, internal PDF links, hierarchical bookmarks, and PDF `/PageLabels`.
- **Single-Pass Desktop Preview → Print Seam**: `PaginatedView` emits a serializable `PrintDocument` snapshot; desktop/Electron hosts print the frozen preview directly and call browser-free `completePdf()` (`pageweft/pdf`) to inject bookmarks and verify physical geometry without re-paginating.
- **Sandboxed Script Preparation & Declarative `FailurePolicy`**: Input scripts are disabled by default; when explicitly enabled, they run once in an isolated realm to produce an inert `Stable Snapshot`, while structured asset/script failures route through caller-owned `abort | continue | keep | skip | replace` policies and `onEvent` lifecycle telemetry.

---

## Architecture & Entrypoints

```mermaid
flowchart TB
  subgraph Core["Shared Core (Zero Node / Puppeteer Coupling)"]
    C["Contract & Validation (RenderInput, PaginationReport, PageweftError)"]
    S["Inert Stable Snapshot & Declarative FailurePolicy"]
    K["Pagination Kernel (@page, Tables, Footnotes, Side-Notes, Convergent TOC)"]
    C --> S --> K
  end

  K --> B["pageweft / pageweft/browser\nPaginatedView (DOM Pages + PrintDocument)"]
  K --> N["pageweft/node\nrenderPdf() via puppeteer-core"]
  B -. "Host Native Print" .-> P["pageweft/pdf\ncompletePdf() Bookmarks & PageLabels"]
  N --> CLI["pageweft CLI\nFile / Stdin -> PDF + JSON Report"]
```

| Use Case | Entrypoint | Output |
| --- | --- | --- |
| Embed interactive paginated preview in Web / Desktop apps | `pageweft` or `pageweft/browser` | Paginated iframe DOM, `pageCount`, `PaginationReport`, `PrintDocument` |
| Generate PDFs in Node services or build pipelines | `pageweft/node` | `Uint8Array` PDF bytes + validated `PaginationReport` |
| Finalize host-printed PDFs (bookmarks, `/PageLabels`, geometry check) | `pageweft/pdf` | Finalized `Uint8Array` PDF bytes (no Chromium dependency) |
| Export from files or `stdin` in shell / CI | `pageweft` CLI | PDF file or `stdout`, optional `--report` JSON |

---

## Quick Start

### Requirements

- **Node.js** `20+` and **pnpm** `10+`
- Local **Chrome / Chromium** `120+` (`puppeteer-core` reuses your installed browser and never downloads Chromium during install; set `CHROMIUM_EXECUTABLE_PATH` if needed)

### Launch the Interactive Playground (21 Real-World Scenarios)

```bash
git clone https://github.com/dxc111/page-weft.git
cd page-weft
pnpm install
pnpm dev
```

Open **[`http://127.0.0.1:6006/#/playground`](http://127.0.0.1:6006/#/playground)** to explore 21 categorized document templates—books, technical specs, financial ledgers, multi-page footnotes, right-margin side-notes, mixed portrait/landscape appendices, and live URL imports—and copy ready-to-run Browser or Node integration code.

### Run the CLI Directly

```bash
pnpm run build
printf '<article><h1>Hello, Pageweft</h1><p>Typeset locally.</p></article>' \
  | node dist/cli.js - --base-dir . --output hello.pdf
```

---

## SDK Usage

### 1. Browser Paginated Preview (`pageweft`)

```ts
import { PaginatedView } from "pageweft";

const view = new PaginatedView(document.querySelector("#preview")!);
const controller = new AbortController();

const result = await view.render(
  {
    source: "<section id='cover'>Title</section><nav id='toc'></nav><main id='body'><h1>Chapter 1</h1><p>Body...</p></main>",
    format: "A4",
    marginMm: 16,
    toc: { container: "#toc", maxPasses: 8 },
    sections: [
      { from: "#cover", numbering: false, pageTemplate: { header: "", footer: "" } },
      { from: "#toc", numbering: { style: "lower-roman", start: 1 } },
      { from: "#body", numbering: { style: "decimal", start: 1 } },
    ],
    pageTemplate: {
      header: "<span>Architecture Guide</span>",
      footer: "<span data-pageweft-page></span> / <span data-pageweft-pages></span>",
    },
  },
  {
    signal: controller.signal,
    onEvent: (event) => console.log(event.type),
  },
);

console.log(result.pageCount, result.report.diagnostics.performance);
```

### 2. CSS `@page` Named Pages & Mixed Orientations

```css
@page { size: A5; margin: 16mm; }
@page cover { margin: 0; background-color: #e8eff5; }
@page body:left { margin-left: 14mm; margin-right: 20mm; }
@page body:right { margin-left: 20mm; margin-right: 14mm; }
@page wide { size: A4 landscape; margin: 12mm; }

.cover { page: cover; }
.body { page: body; }
.wide { page: wide; }
```

### 3. Headless Node PDF Export (`pageweft/node`)

```ts
import { writeFile } from "node:fs/promises";
import { renderPdf } from "pageweft/node";

const output = await renderPdf(
  {
    html: "<article><h1>Quarterly Report</h1><p>...</p></article>",
    toc: true,
    outline: true,
  },
  {
    baseDirectory: process.cwd(),
    allowRemoteResources: false, // Secure local-only default
  },
);

await writeFile("report.pdf", output.bytes);
console.log(output.report.diagnostics.pageOverflow.count);
```

### 4. Desktop Single-Pass Print Finisher (`pageweft/pdf`)

```ts
import { completePdf } from "pageweft/pdf";

// Print result.printDocument.html using the host WebView / Electron print API,
// then validate physical geometry and inject PDF bookmarks + logical PageLabels:
const finalPdfBytes = await completePdf(rawPrintedBytes, result.printDocument, {
  title: "My Book",
  author: "Arllo",
});
```

---

## Verification & Development

```bash
pnpm run typecheck      # Strict TypeScript compilation check
pnpm test               # Fast unit test suite (59 tests)
pnpm run build          # Multi-entry ESM + .d.ts bundle (tsup)
pnpm run test:browser   # 22 Chromium layout, table, TOC, named-page & stress suites
pnpm run test:node      # Headless PDF, events, preparation & CLI suites
pnpm run test:package   # Isolated npm tarball consumer verification
pnpm run build:docs     # Standalone Playground & documentation site build
pnpm run test:docs      # End-to-end Playground & downloadable package verification
```

---

## Repository & AI-Native Engineering Map

Structured for human clarity and AI coding agents (Claude Code, Codex, Cursor):

```text
page-weft/
├── CLAUDE.md                 # Concise Claude Code harness commands & doc routing
├── AGENTS.md                 # Unidirectional layer rules, entrypoint seams & TDD gates
├── GLOSSARY.md / CONTEXT.md  # Ubiquitous domain language (Stable Snapshot, PrintDocument, etc.)
├── .claude/settings.json     # Scoped safe verification permissions
├── src/                      # Isomorphic TypeScript contracts, pagination kernel & adapters
├── test/                     # 56 unit, browser acceptance, stress & tarball consumer suites
├── scripts/                  # Smoke tests, stress benchmarks & build verification scripts
└── docs/                     # Architecture specs, ADRs & Vite/Node interactive Playground
```

Start at [`docs/README.md`](./docs/README.md) for the complete architecture, ADR, and Playground guide.

---

## License

Released under the [MIT License](./LICENSE).
