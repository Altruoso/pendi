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

| Path                   | Package           | Tech                        |
| ---------------------- | ----------------- | --------------------------- |
| `apps/pendi/api`       | `@pendi/api`      | NestJS API                  |
| `apps/pendi/web`       | `@pendi/web`      | SvelteKit (SPA)             |
| `apps/pendi/native`    | `@pendi/native`   | Tauri + SvelteKit           |
| `packages/ts/types`    | `@pendi/types`    | Shared Zod schemas (tsup)   |
| `packages/ts/client`   | `@pendi/client`   | Backend-agnostic API client |
| `packages/ts/app-core` | `@pendi/app-core` | Shared cross-client logic   |
| `packages/ts/ui`       | `@pendi/ui`       | Shared Svelte components    |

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

Source is bind-mounted, so edits to the API and web client hot-reload. The shared
> **Dev speed note.** The container mounts the repo at `/app`, and
> `.dockerignore` does **not** apply to bind mounts. Anything huge left in the
> working tree is therefore visible to every container, and on macOS every walk
> of it is slow. `apps/pendi/native/src-tauri/{target,gen}` are shadowed with
> empty volumes for exactly this reason (they were 52 GB and 5.8 GB); if you add
> another large generated directory, shadow it too.

`@pendi/*` packages are built automatically on every `docker compose up` by a one-shot
`packages` service (the API and web wait for it), so a fresh checkout just works and new
packages are picked up with no extra wiring. To rebuild a shared package while the stack
is already running, run `docker compose up packages` (or `pnpm --filter @pendi/<pkg>
build` on the host). After dependency changes, rebuild the image with `docker compose up
--build`. The native (Tauri) app is not containerised — run it on the host with `pnpm
dev:native`.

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

## API URL (build-time)

The web client talks to **one** API origin, and it is **baked in at build time** from
`PUBLIC_API_URL` (in the monorepo root `.env`). The web client has no runtime API
switcher — to point it at a different API you change `PUBLIC_API_URL` and rebuild
(or restart the dev server). The native (Tauri) app uses the same `PUBLIC_API_URL` as
its **default** endpoint, but may switch to a self-hosted instance at runtime.

```bash
# .env — must include the `/api` global prefix (see apps/pendi/api/src/main.ts);
# without it every call 404s (e.g. /oauth/providers).
PUBLIC_API_URL=http://localhost:3000/api
```

For **mobile dev** (`tauri android|ios dev`) the phone reaches your local stack over a
Cloudflare tunnel — auto-started per run, or a stable named one you configure. See
[docs/DEV_TUNNEL.md](docs/DEV_TUNNEL.md).

## Testing the web client against the API

The home page shows a small connectivity indicator (`API connected · <url>`).

**With Docker (both together):**

```bash
cp .env.example .env        # first time
docker compose up           # api :3000, web :5173, db :8000
# open http://localhost:5173 → the indicator should read "API connected"
```

**With the local toolchain (two terminals):**

```bash
# terminal 1 — API on :3000
pnpm dev:api

# terminal 2 — web on :5173 (reads PUBLIC_API_URL from the root .env at startup)
pnpm dev:web
# open http://localhost:5173
```

CORS is enabled on the API (any origin in dev; set `CORS_ORIGIN` to restrict). If you
change `PUBLIC_API_URL`, restart `pnpm dev:web` so the new value is baked in. To test a
production build of the web client: `pnpm --filter @pendi/web build && pnpm --filter
@pendi/web preview` (with the API running).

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
