# Pendi — Architecture & Deployment Model

Pendi is a **client application** that can run in several connectivity modes. The
client is backend-agnostic: the same app supports collaboration via a remote API or
fully standalone operation.

## Connectivity Modes

### Connected modes (collaboration features available)

- **Default hosted API** — the company-hosted backend. The standard, zero-config
  option for most users.
- **Self-hosted API** — a user and their friend group can run their own instance of
  the backend. The client must let users point at an arbitrary self-hosted endpoint
  and interoperate with it exactly as it would with the default API.

### Standalone modes (single user, no collaboration features)

- **BYOK (bring your own key)** — the user supplies their own model-provider API key.
  The client talks to the AI provider directly; planning works solo without any
  Pendi backend.
- **On-device** — inference runs locally with no network dependency, distributed as
  platform-native background/bundled assets: background assets on iOS/macOS, and the
  equivalent packaging on Android and Windows.

## Monorepo Layout

pnpm + Turborepo workspace. TypeScript packages are managed by pnpm; Rust crates
under `packages/rust/` (and the Tauri app's `src-tauri/`) are managed by Cargo.

```
pendi/
├── apps/
│   └── pendi/
│       ├── api/      @pendi/api      — NestJS backend (default hosted & self-hostable)
│       ├── web/      @pendi/web      — SvelteKit SPA client
│       └── native/   @pendi/native   — Tauri + SvelteKit desktop/mobile client
├── packages/
│   └── ts/
│       ├── types/    @pendi/types    — shared Zod schemas + inferred types (tsup)
│       ├── client/   @pendi/client   — backend-agnostic API client
│       ├── app-core/ @pendi/app-core — shared cross-client logic (Svelte library)
│       └── ui/       @pendi/ui       — shared Svelte component library
├── docs/
├── docker/dev/Dockerfile     (shared dev image for api + web)
├── docker-compose.yml        (dev stack: api, web, surrealdb, surrealist)
├── .env.example
├── .github/workflows/        (CI: code-quality, build, test)
├── pnpm-workspace.yaml       (workspaces + dependency catalog)
├── turbo.json
└── package.json
```

Tooling: **NestJS** (API), **SvelteKit** (web), **Tauri** (native), **Turborepo**
task running, and a pnpm **catalog** pinning shared versions. `zod` and
`sveltekit-superforms` are wired in from the start. Both client apps run as SPAs
(`adapter-static` with an `index.html` fallback, SSR disabled) since they are
backed by the Pendi API rather than a SvelteKit server.

### Running it

The dev stack runs with Docker: `cp .env.example .env && docker compose up` brings up
the API, web client, SurrealDB, and Surrealist together (source bind-mounted for hot
reload). The native Tauri app runs on the host. See the [README](../README.md) for
ports and the local-toolchain alternative.

Common commands (from the repo root):

- `pnpm dev` — run everything via Turbo (`pnpm dev:api` / `dev:web` / `dev:native` for one)
- `pnpm build` — build all packages and apps
- `pnpm check` — type-check the whole workspace

## Design Implications

- The AI/planning layer must be abstracted behind a single interface so the backend
  (hosted, self-hosted, direct-BYOK, or on-device) is a swappable provider.
- Collaboration features are gated to the connected modes and must degrade
  gracefully when the user is standalone.
