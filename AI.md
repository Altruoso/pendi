# Project Instructions

Common instructions for all AI agents and assistants working in this repository.
This file (`AI.md`) is the single source of truth; all agent-specific configuration
files (`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, etc.) are symlinks to it.

## Project

**Cadence** — an AI day-planning companion that learns your energy, rhythms, and
life, and builds a day actually worth living. See the product pitch in
[`docs/Cadence_Pitch.md`](docs/Cadence_Pitch.md) for full concept, tiers, pricing,
business model, and roadmap.

## Architecture & Deployment Model

Cadence is a **client application** that can run in several connectivity modes. The
client is backend-agnostic: the same app supports collaboration via a remote API or
fully standalone operation.

**Connected modes (collaboration features available):**

- **Default hosted API** — the company-hosted backend. The standard, zero-config
  option for most users.
- **Self-hosted API** — a user and their friend group can run their own instance of
  the backend. The client must let users point at an arbitrary self-hosted endpoint
  and interoperate with it exactly as it would with the default API.

**Standalone modes (single user, no collaboration features):**

- **BYOK (bring your own key)** — the user supplies their own model-provider API key.
  The client talks to the AI provider directly; planning works solo without any
  Cadence backend.
- **On-device** — inference runs locally with no network dependency, distributed as
  platform-native background/bundled assets: background assets on iOS/macOS, and the
  equivalent packaging on Android and Windows.

Design implication: the AI/planning layer must be abstracted behind a single
interface so the backend (hosted, self-hosted, direct-BYOK, or on-device) is a
swappable provider. Collaboration features are gated to the connected modes and must
degrade gracefully when the user is standalone.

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
