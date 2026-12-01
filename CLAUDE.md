# CLAUDE.md — Pageweft Quick Reference

Zero-dependency isomorphic HTML/CSS pagination, host browser preview (`pageweft` / `pageweft/browser`), headless PDF export (`pageweft/node` / CLI), and desktop post-print finisher (`pageweft/pdf`).

For module dependency laws, architectural invariants, and acceptance gates, read [`AGENTS.md`](./AGENTS.md). For ubiquitous domain language, read [`GLOSSARY.md`](./GLOSSARY.md) (and [`CONTEXT.md`](./CONTEXT.md)).

## Verification Gates (Run Before Every Commit)

```bash
# 1. Strict TypeScript check across SDK and tests
pnpm run typecheck

# 2. Fast unit test suite (59 tests across contracts, options, tasks, TOC, numbering, PDF finisher)
pnpm test

# 3. Multi-entry ESM + .d.ts production bundle (tsup)
pnpm run build

# 4. Interactive Playground & documentation site build
pnpm run build:docs

# 5. Full browser / Node / tarball acceptance suites (requires local Chrome/Chromium 120+)
pnpm run test:browser
pnpm run test:node
pnpm run test:package
```

## Progressive-Disclosure Documentation Map

Open only the first document matching your task; follow deeper links only when required:

| Topic | Primary Entrypoint | Deeper Context |
| --- | --- | --- |
| Layered architecture & adapter seam | [`docs/architecture.md`](./docs/architecture.md) | [`docs/architecture-deepening.md`](./docs/architecture-deepening.md) |
| Domain vocabulary | [`GLOSSARY.md`](./GLOSSARY.md) | [`CONTEXT.md`](./CONTEXT.md) |
| Browser vs. headless separation | [`docs/adr/0001-separate-browser-preview-from-headless-export.md`](./docs/adr/0001-separate-browser-preview-from-headless-export.md) | `src/browser/` & `src/headless/` |
| Convergent TOC & frozen `PrintDocument` | [`docs/adr/0002-convergent-toc-and-frozen-print-document.md`](./docs/adr/0002-convergent-toc-and-frozen-print-document.md) | [`docs/desktop-integration.md`](./docs/desktop-integration.md) |
| Named `@page` rules & mixed paper sizes | [`docs/named-pages-implementation.md`](./docs/named-pages-implementation.md) | `src/browser/pagination/page-rules.ts` |
| Footnotes & positioned side-notes | [`docs/side-notes-design.md`](./docs/side-notes-design.md) | `src/browser/pagination/annotations.ts` |
| Pagination feature coverage & limits | [`docs/pagination-requirements.md`](./docs/pagination-requirements.md) | [`docs/playground-coverage.md`](./docs/playground-coverage.md) |

## Core Invariants

1. **Unidirectional Layering**: `Contract/Domain` → `Pagination Kernel` (`src/browser/pagination/`) → `Browser Adapter` / `Headless Adapter` → `Playground / CLI`. Inner layers never import Puppeteer, Node built-ins, CLI flags, or HTTP servers.
2. **Inert Stable Snapshot**: Scripts are disabled by default. When enabled (`scripts.enabled`), they run once in an isolated realm (`sandbox` iframe or dedicated preparation page), emit a sanitized, script-free `Stable Snapshot`, and never re-execute during pagination or TOC passes.
3. **Host-Owned Failure Policy**: Structured preparation/resource failures invoke the caller's declarative `FailurePolicy` (`abort | continue | keep | skip | replace`) without exposing mutable live pagination DOM.
4. **Single-Pass Print Seam**: Desktop hosts paginate once in `PaginatedView`, print the frozen `PrintDocument`, and finalize bookmarks/page labels via `completePdf()` (`pageweft/pdf`) without launching a second Chromium instance.
