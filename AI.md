# Project Instructions

Common instructions for all AI agents and assistants working in this repository.
This file (`AI.md`) is the single source of truth; all agent-specific configuration
files (`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, etc.) are symlinks to it.

## Project

**Pendi** — an AI day-planning companion that learns your energy, rhythms, and
life, and builds a day actually worth living. See the product pitch in
[`docs/Pendi_Pitch.md`](docs/Pendi_Pitch.md) for full concept, tiers, pricing,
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

## Design & Product (required reading for any UI work)

The visual and product direction lives in [`DESIGN.md`](DESIGN.md) and
[`PRODUCT.md`](PRODUCT.md). Pendi should feel **welcoming, warm, and comfy** — a
companion for a healthy, holistic, productive day — while staying calm and
professional. Follow them for any UI change. In short:

- **shadcn-svelte is the component vocabulary.** Use it wherever a component fits;
  don't hand-roll what shadcn covers. Components live in `@pendi/ui`; add more with
  `pnpm --filter @pendi/ui add <component>`. The design system (Tailwind v4 tokens,
  warm theme presets, energy/kind color language) is `@pendi/ui`'s `app.css`, imported
  by the apps via `@pendi/ui/styles`.
- **Modals are platform-aware: never a bare `Dialog` for an add/create/edit/settings
  surface.** Use the shared `ResponsiveModal` (`@pendi/ui/responsive-modal`), which
  renders a centered `Dialog` on desktop (`min-width: 640px`) and a thumb-reachable
  bottom `Sheet` on phone/native from one bound `open` — both height-capped and
  scrollable, so tall forms never overflow. Pass `title`/`description` props and the
  body as children (don't re-add `Dialog.Header` or a per-modal `max-h`). Reserve bare
  `Dialog` for passive confirm/detail popups, never input surfaces. When a modal grows
  tall, group its controls into collapsible sections (`@pendi/ui/collapsible`, the
  Life-tab pattern) rather than letting it scroll into a wall.
- **Theming** is two axes on `<html>`: `data-theme` (dawn | dusk | light | dark) and
  `data-accent` (clementine default, …), applied client-side from `pendi_prefs`.
- **Calendars / scheduling** are built on `@internationalized/date` + the shadcn
  Calendar primitives (never raw `Date` math for user-facing dates), composed into
  presentational components in `@pendi/ui` (e.g. `day-plan-calendar`). This mirrors the
  sibling project hazyquill's approach.
- Warm, encouraging tone — no streaks-as-pressure, guilt, or manufactured urgency.

## AI Is a Feature, Never a Gate (required)

**No feature may be locked behind the LLM layer.** Every capability must have
sensible defaults and a manual form/UI path; AI is an accelerator on top —
an optional way to fill the same form faster — never the only door. The rule,
concretely:

- Every LLM tool performs an operation the user could perform by hand through
  a form or button. If a tool exists with no manual equivalent, that is a bug:
  build the form.
- Prefilled/preset data (exam catalogs, suggestions, classifications) is a
  convenience that PREFILLS an editable form — never a final answer. Presets
  go stale; users correct them; the user's edit always wins and remains
  editable later.
- Deterministic behavior (engine, defaults, quotas, placement) must be
  complete and useful with zero AI keys configured. AI refines copy, converts
  natural language to structured input, and suggests — it never owns a
  capability.
- LLM tools live one-per-file as `*.llm.tool.ts`, accepting structured input
  that maps 1:1 to the manual form's fields, so the two paths can never
  drift apart.

## Commits & AI Attribution (required)

**AI is never to be attributed in commits.** Do not add `Co-Authored-By` lines for
any AI tool, do not mention Claude/Codex/Gemini/Copilot in commit messages, and do
not add "Generated with AI" trailers.

In today's sea of internet slop, nobody cares _which_ AI someone used — what matters
is _who_ is filtering that slop and whether they are doing it correctly. AI is a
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
