# Pendi

**Cadence's successor name — Pendi.** An AI day-planning companion that learns your
energy, rhythms, and life, and builds a day actually worth living.

- Product pitch: [`docs/Pendi_Pitch.md`](docs/Pendi_Pitch.md)
- Architecture & deployment model: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- Product direction: [`PRODUCT.md`](PRODUCT.md) · Visual system: [`DESIGN.md`](DESIGN.md)
- Agent / contributor instructions: [`AI.md`](AI.md)

The UI is warm, welcoming, and calm (a companion for a healthy, holistic, productive
day) built on shadcn-svelte. Components live in `@pendi/ui`; calendars use
`@internationalized/date` + the shadcn Calendar primitives. See `DESIGN.md`.

## Stack

pnpm + Turborepo monorepo.

| Path                     | Package          | Tech                        |
| ------------------------ | ---------------- | --------------------------- |
| `apps/pendi/api`         | `@pendi/api`     | NestJS API                  |
| `apps/pendi/web`         | `@pendi/web`     | SvelteKit (SPA)             |
| `apps/pendi/native`      | `@pendi/native`  | Tauri + SvelteKit           |
| `packages/ts/types`      | `@pendi/types`   | Shared Zod schemas (tsup)   |
| `packages/ts/client`     | `@pendi/client`  | Backend-agnostic API client |
| `packages/ts/app-core`   | `@pendi/app-core`| Shared cross-client logic   |
| `packages/ts/ui`         | `@pendi/ui`      | Shared Svelte components     |

## Run it (Docker — the easy way)

The whole dev stack — API, web client, SurrealDB, and Surrealist — comes up with one
command:

```bash
cp .env.example .env   # first time only
docker compose up
```

- Web client → http://localhost:5173
- API → http://localhost:3000
- SurrealDB → `ws://localhost:8000/rpc`
- Surrealist (DB UI) → http://localhost:8190

Source is bind-mounted, so edits to the API and web client hot-reload. Edit a shared
`@pendi/*` package and rebuild it (`pnpm --filter @pendi/<pkg> build`) to pick it up.
The native (Tauri) app is not containerised — run it on the host with `pnpm dev:native`.

## Run it (local toolchain)

Requires Node ≥ 20 and pnpm 10.

```bash
pnpm install
pnpm dev          # everything via Turbo
# or individually:
pnpm dev:api      # NestJS API
pnpm dev:web      # SvelteKit web
pnpm dev:native   # Tauri desktop/mobile app
```

## Common tasks

```bash
pnpm build         # build all packages and apps
pnpm check         # type-check the whole workspace
pnpm lint          # prettier + eslint
pnpm format        # write prettier formatting
pnpm test          # run tests
```

## CI

GitHub Actions run on every push / PR to `main`:

- **Code Quality** — format check, lint, type-check, Rust fmt + clippy (Tauri crate)
- **Build** — `turbo build` across the workspace, uploads artifacts
- **Tests** — `turbo test` + Rust tests

See [`.github/workflows`](.github/workflows).
