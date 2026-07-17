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

## Data & storage

**Database: SurrealDB v3** (`surrealdb/surrealdb:v3.1.3`, RocksDB backend in dev).

This was a deliberate choice, not just the scaffold default. SurrealDB was weighed
against libSQL/SQLite and Postgres specifically for Pendi's shape — and it was kept for
v3 because it is the one engine that runs **both embedded (in the Tauri/Rust client for
on-device & BYOK modes) and as a server (for hosted & self-hosted)** with the same query
language and data model, which maps cleanly onto the four connectivity modes above. Live
queries also give realtime collaboration out of the box, and it keeps parity with the
sibling projects (syr/syren). The accepted trade-offs are a younger engine and
major-version churn (hence pinning a specific v3 tag).

- The alternatives, for the record: **libSQL/SQLite + Drizzle** (best reliability and
  offline-first sync, weaker multi-model) and **Postgres** (best hosted scale + pgvector,
  but can't embed → needs a separate on-device store). Revisit if on-device sync fidelity
  or hosted scale becomes the dominant constraint.
- **Upgrading across majors needs a data migration** (`surreal export` → `surreal import`);
  the dev `db/data` volume is disposable, so wiping it is fine in development.
- v3 CLI uses `--username` / `--password` (the old `--user` / `--pass` are still aliases).

## Media metadata: distributed keyless lookups

Media search fans out over a free-first provider lineup (`@pendi/media-providers`,
shared verbatim by hosted and on-device): AniList (anime/manga), TVmaze (live-action
TV), Open Library (books) — all **keyless and CORS-open** — plus TMDB (movies/TV) and
IGDB+HLTB (games), which need server-held keys. Keyless providers rate-limit **per
IP**, so a hosted server proxying every user's searches through one address is the
bottleneck. The fix: the agent loop delegates the keyless slice to the requesting
user's own browser mid-turn, spreading that traffic across per-user IPs and rate
buckets, while keyed providers stay server-side (their secrets never ship to a client).

```
                       one hosted chat turn (search_media)

   USER'S BROWSER                            PENDI API                  KEYED PROVIDERS
 ┌─────────────────────┐  ① SSE `lookup`   ┌────────────────────┐     ┌────────────────┐
 │ pendi-chat          │◀──────────────────│ ChatService        │──②─▶│ TMDB           │
 │  keylessLineup()    │   {id,query,kind} │  hybrid mediaSearch│     │ IGDB + HLTB    │
 │   ├─ AniList        │                   │                    │     │ (server keys)  │
 │   ├─ TVmaze         │  ③ POST           │  ┌──────────────┐  │     └────────────────┘
 │   └─ Open Library   │   /chat/lookup    │  │ LookupBroker │  │
 │  (user's own IP +   │──────────────────▶│  │ UUID id      │  │   ④ merge + dedupe
 │   rate buckets)     │   strict zod      │  │ owner-checked│  │     (keyed first) ──▶
 └─────────────────────┘   boundary        │  │ one-shot, 8s │  │     model context +
                                           │  └──────────────┘  │     tappable picker
                                           └────────────────────┘
```

① and ② run concurrently. If ③ never arrives (closed tab, pre-lookup client, old
app version), the broker resolves `null` after 8s and the server runs the keyless
slice itself (`searchKeylessOnly`) — a turn can degrade to fully-server-side, never
stall or thin. Clients opt in per turn (`lookups: true` on `POST /chat`); on-device
mode has no delegation at all — its providers already run on the device.

**Trust boundary** — the browser's callback is *user-supplied data* and is treated
accordingly:

- **Scope**: `/chat/lookup` is auth-gated; the broker id is an unguessable UUID,
  owner-checked against the pending turn's user, and single-shot. A delivery can
  only ever answer the caller's OWN in-flight lookup — there is nothing cross-user
  to poison and no replay.
- **Strict schema, reject-not-trim** (`ChatLookupResult` / `ChatLookupMedia`):
  every string bounded, `imageUrl`/`url` **https-only**, numbers finite and
  plausible, ≤40 rows. Honest clients pre-shape with the shared
  `toChatLookupResults` sanitizer; a rejected payload just means the turn falls
  back server-side.
- **Sinks stay guarded regardless**: picker-card art is https-filtered again at
  card build, `TrackedMediaRepository.track` (the single write choke for every
  tracking path) drops non-https `url`/`imageUrl`, and the provider-link button
  render-guards legacy rows. Worst case for a tampered-but-schema-valid payload
  is the user injecting fabricated titles into their *own* chat context — the
  same trust level as typing them.

## Day planning (energy + recommendations)

The planning logic — the predicted energy curve, the activity-effects layer, the
recommender, and the interest-cadence scheduler — lives in the shared **`@pendi/engine`**
package. It is pure (depends only on `@pendi/types`; no I/O, DB, or secrets), so the
**same code runs server-side (API, for the web client) and on-device (native, offline)**.
The science it implements is documented in [`ENERGY_MODEL.md`](ENERGY_MODEL.md).

- **Generator seam** (`apps/pendi/api/src/plans`): a `PlanGenerator` bound by factory —
  `HeuristicGenerator` (pure `@pendi/engine`) by default, `ClaudeGenerator` when
  `ANTHROPIC_API_KEY` is set. Claude **wraps** the engine: the energy curve + blocks are
  computed deterministically, then Claude rewrites only the *copy/intro*; on any failure
  it falls back to the engine's text. The science never changes.
- **Weather**: Open-Meteo (free, no key), geocoded from the profile's location label.
- **Accounts**: **web is account-required**, handled by **Better Auth** mounted at
  `/api/auth/*` (email/password, email verification, password reset, bearer sessions). Accounts
  and sessions live in their own SurrealDB v3 tables via the **`@pendi/surreal-better-auth`**
  adapter (a separate package; uses `type::record()` and pre-creates schemaless tables for v3).
  The web app uses the Better Auth client in **bearer mode**: it stores the `set-auth-token`
  header and sends `Authorization: Bearer`, which also authenticates the app's profile/plan
  routes through the Nest `AuthGuard` (`auth.api.getSession`). Profiles/plans are keyed by the
  Better Auth user id. **Native** keeps the profile locally and runs the engine offline. Pure
  logic stays in `@pendi/engine` so native needs no API.
- **Mail**: a small `MailSender` seam (`apps/pendi/api/src/mail`) selected by `MAIL_TRANSPORT` —
  `smtp` (default → **Mailpit** in dev, catch-all inbox at http://localhost:8025) or `resend`
  (stub adapter for the real Resend HTTP API). Better Auth's verification/reset callbacks send
  through it.
- **Persistence (the store strategy)**: `apps/pendi/api/src/store` defines a `Store`
  interface with two implementations — `SurrealStore` (real SurrealDB v3, profiles + plan
  history) and `MemoryStore` (fallback). `StoreService` selects **SurrealDB when `SURREALDB_URL`
  is set and reachable** (logs `Persistence: SurrealDB`), else falls back to memory with a loud
  warning. Verified: accounts (Better Auth) + profiles survive an API restart in SurrealDB v3.
  - Uses the **`surrealdb@2.x` JS SDK** (the v1.x client could not handshake a v3 server).
  - v3 specifics handled in `connectSurreal`/`SurrealStore`: connect as root then `DEFINE
    NAMESPACE/DATABASE IF NOT EXISTS` before selecting them; records use **`type::record()`**
    (v3 renamed `type::thing`); schemaless tables. The same `connectSurreal` helper backs both
    the app store and the Better Auth adapter so they share one database.

## Design Implications

- The AI/planning layer must be abstracted behind a single interface so the backend
  (hosted, self-hosted, direct-BYOK, or on-device) is a swappable provider.
- The storage layer follows the same rule: SurrealDB embedded on-device, SurrealDB
  server when connected — one model, swapped by mode.
- Collaboration features are gated to the connected modes and must degrade
  gracefully when the user is standalone.
