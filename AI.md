# Project Instructions

Common instructions for all AI agents and assistants working in this repository.
This file (`AI.md`) is the single source of truth; all agent-specific configuration
files (`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, etc.) are symlinks to it.

## Project

**Cadence** — an AI day-planning companion that learns your energy, rhythms, and
life, and builds a day actually worth living. See the product pitch in
[`docs/Cadence_Pitch.md`](docs/Cadence_Pitch.md) for full concept, tiers, pricing,
business model, and roadmap.

## Architecture

The connectivity and deployment model (hosted / self-hosted APIs, standalone BYOK and
on-device modes) and the full monorepo layout live in
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). Keep architecture detail there, not in
this file.

**Stack at a glance:** pnpm + Turborepo monorepo. `apps/pendi/{api,web,native}` —
NestJS API, SvelteKit web, Tauri native. `packages/ts/{types,client,app-core,ui}` —
shared TypeScript packages (`@pendi/*`). Rust crates live under `packages/rust/`.
`zod` and `sveltekit-superforms` are wired in from the start; shared versions are
pinned in the pnpm catalog (`pnpm-workspace.yaml`). Run `pnpm dev` / `pnpm build` /
`pnpm check` from the root.

## Commits & AI Attribution (required)

**AI is never to be attributed in commits.** Do not add `Co-Authored-By` lines for
any AI tool, do not mention Claude/Codex/Gemini/Copilot in commit messages, and do
not add "Generated with AI" trailers.

In today's sea of internet slop, nobody cares *which* AI someone used — what matters
is *who* is filtering that slop and whether they are doing it correctly. AI is a
tool, not a colleague you can point to and blame. The human author owns every commit
and is accountable for it. Write commit messages as the author, full stop.

## MarkItDown Preprocessing (required)

Before reading or reasoning about any non-text source file (PDF, DOCX, PPTX, XLSX,
images, audio, HTML, CSV, JSON, XML, ZIP, EPUB, and other formats MarkItDown
supports), **always preprocess it through [MarkItDown](https://github.com/microsoft/markitdown)
first** and work from the resulting Markdown. Do not attempt to parse these binary
or rich formats directly.

```bash
markitdown path/to/source.pdf -o path/to/source.md
```

Save the generated Markdown alongside the source (same directory, same basename,
`.md` extension) so it can be reused and version-controlled.

MarkItDown is installed via pipx:

```bash
pipx install 'markitdown[all]'
```

Supported file types that **must** be preprocessed with MarkItDown include:
PDF, PowerPoint (PPTX), Word (DOCX), Excel (XLSX/XLS), images (EXIF + OCR),
audio (EXIF + speech transcription), HTML, text-based formats (CSV, JSON, XML),
ZIP archives (iterates contents), YouTube URLs, EPubs, and Outlook (MSG) messages.
