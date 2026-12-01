# Pageweft Documentation & Interactive Playground

This directory contains both the **architecture & engineering design specifications** (`*.md`, `adr/`, `content/`) and the standalone **Interactive Playground & Developer Site** (`src/`, `server/`, `build.ts`).

## 1. Architecture & Engineering Docs Index

| Category | Document | Summary |
| --- | --- | --- |
| **Architecture** | [`architecture.md`](./architecture.md) | Unidirectional layered architecture, `Stable Snapshot` preparation protocol, `FailurePolicy`, and pagination kernel boundaries |
| **Architecture** | [`architecture-deepening.md`](./architecture-deepening.md) | Deep-module review, $O(1)$-slice table fragmentation optimization, and host boundary hardening |
| **ADR 0001** | [`adr/0001-separate-browser-preview-from-headless-export.md`](./adr/0001-separate-browser-preview-from-headless-export.md) | Why `PaginatedView` (Browser) and `renderPdf` (Headless) use separate adapters over one shared kernel |
| **ADR 0002** | [`adr/0002-convergent-toc-and-frozen-print-document.md`](./adr/0002-convergent-toc-and-frozen-print-document.md) | Bounded fixed-point TOC pagination and serializable `PrintDocument` + `completePdf()` desktop seam |
| **Features** | [`named-pages-implementation.md`](./named-pages-implementation.md) | CSS `@page` named pages, `:first/:left/:right/:blank` selectors, and mixed paper geometry |
| **Features** | [`side-notes-design.md`](./side-notes-design.md) & [`side-notes-research.md`](./side-notes-research.md) | Positioned margin side-notes coexisting with footnotes and dual-column layout strategies |
| **Features** | [`toc-implementation-research.md`](./toc-implementation-research.md) | Multi-pass TOC convergence, author-supplied `<nav>` hydration, and PDF outline mapping |
| **Host Integration** | [`desktop-integration.md`](./desktop-integration.md) & [`electron-real-cases.md`](./electron-real-cases.md) | Single-pass preview-to-print desktop integration, custom asset protocols, and verification records |
| **Requirements & Prior Art** | [`pagination-requirements.md`](./pagination-requirements.md), [`html-to-pdf-open-source-research.md`](./html-to-pdf-open-source-research.md), [`open-source-pagination-issue-audit.md`](./open-source-pagination-issue-audit.md) | W3C Paged Media capability matrix and comparative audit of open-source pagination engines |

---

## 2. Running & Deploying the Interactive Playground

```bash
# From the repository root
pnpm install
pnpm --dir docs dev
pnpm --dir docs build
pnpm --dir docs start
```

- **Local dev URL**: `http://127.0.0.1:6006/` (`/#/playground`), featuring 21 real-world typesetting scenarios across books, reports, ledgers, side-notes, and mixed-paper layouts.
- **Standalone production artifact**: Copy `docs/dist/` to any server with Node.js `20.19+` and run `HOST=0.0.0.0 PORT=8080 node server.mjs` (zero `node_modules` required; supports `BASE_PATH=/pageweft/`).
- **Static-only hosting**: `docs/dist/public/` can be hosted purely statically for HTML/CSS playground editing; the Node companion server is only needed for public URL stylesheet fetching.
- See [`content/deployment.md`](./content/deployment.md), [`playground-design.md`](./playground-design.md), and [`example-sources.md`](./example-sources.md) for deployment and sample provenance details.
