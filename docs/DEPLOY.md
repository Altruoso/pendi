# Deploying Pendi on Dokploy

Production topology:

| Domain               | What                    | How it's deployed                               |
| -------------------- | ----------------------- | ----------------------------------------------- |
| `app.pendi.io`       | The app (SvelteKit SPA) | Dokploy **Static** app                          |
| `app.pendi.io/api/*` | The API (NestJS)        | Dokploy **Compose** (`docker-compose.prod.yml`) |
| `pendi.io`           | Landing page            | Dokploy **Static** app                          |
| `showcase.pendi.io`  | Showcase                | Dokploy **Static** app                          |

The whole API is served under `/api` (`main.ts` → `setGlobalPrefix('api')`, Better
Auth at `/api/auth`), so the app and API share `app.pendi.io` with no path
rewriting — Traefik just routes `/api/*` to the API container.

---

## 1. API + data layer — Compose

Create a Dokploy **Compose** service from this repo using `docker-compose.prod.yml`.
It runs `surrealdb` (persistent `surreal-data` volume + the `files` cap for
avatars), `valkey` (persistent `valkey-data`), `rabbitmq` (the event bus, on
`rabbitmq-data`), and `api` (built from `docker/prod/Dockerfile.api`,
`node dist/main`).

- **Environment:** paste from `.env.prod.example` (fill in `BETTER_AUTH_SECRET`,
  `SURREALDB_PASS`, `RABBITMQ_PASS`, `RESEND_API_KEY`, `MAIL_FROM`, optionally
  `ANTHROPIC_API_KEY`).
- **Domain:** on the **`api`** service set host `app.pendi.io`, **Path Prefix
  `/api`**, port `3000`, HTTPS. Give it a **higher priority** than the static
  app's `/` router so `/api/*` wins. (No path stripping — the API already
  serves `/api/...`.)
- **Volumes:** `surreal-data`, `valkey-data`, and `rabbitmq-data` are declared in
  the compose; Dokploy persists them. Back up `surreal-data`.
- **RabbitMQ (event bus):** carries live cross-process realtime cues and is the
  foundation for future reliable service-to-service commands. AMQP (`:5672`)
  stays in-network — no domain, no published port. Set a strong `RABBITMQ_PASS`
  **before the first deploy** (the user is seeded once, on a fresh
  `rabbitmq-data` volume; `guest` is removed). The APIs still boot without a
  broker, just without live cross-process updates. Reach the management UI
  (`:15672`) privately — see **[Internal dashboards](#internal-dashboards--private-access)**.
- **Scheduled work is checked at boot, and the API refuses to serve without it.**
  `@nestjs/schedule` keys its jobs by `options.name || randomUUID()`, so two
  `@Cron`s given the same `name:` silently collapse into one at startup and the
  loser simply never runs again — no error, nothing in any log, and no symptom
  but the absence. `main.ts` therefore counts the declared decorators against the
  scheduler's job table after `init()` and throws (exit 1, both colliding sites
  named) rather than starting with a sweep missing. A container that will not
  come up with that error is reporting a code defect, not a deploy or
  environment problem: nothing in the compose, the env, or the volumes can cause
  or fix it. Every `@Cron` in the API is unnamed today, which is why they all
  register. The one case where a healthy API does **not** mean every job
  registered is a `@nestjs/schedule` upgrade that moves the decorator metadata
  this check reads: it then logs `CronRegistration` at `ERROR` saying it is no
  longer checking anything and lets the app serve, since it guards no user
  capability and must never be the reason nobody can log in. That log line is
  the only notice, so treat it as the check being off until someone fixes it.

## 2. The three static apps

Each is an `adapter-static` SvelteKit build. Dokploy's **Static** build type can't
run a monorepo build (no place for a filtered build command), so deploy each as a
Dokploy **Application** with **Build Type = Dockerfile** pointing at the shared
`docker/prod/Dockerfile.static` (builds the one app, serves `build/` via nginx).

Per app — repo `pendi`, branch `main`, **Build Type: Dockerfile**, **Docker File:
`docker/prod/Dockerfile.static`**, **container port `80`**, and **Build Args**:

| App          | Domain              | Build Args                                                                                                                  |
| ------------ | ------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| **landing**  | `pendi.io`          | `PKG=@pendi/landing` · `APP_DIR=apps/pendi/landing`                                                                         |
| **showcase** | `showcase.pendi.io` | `PKG=@pendi/showcase` · `APP_DIR=apps/pendi/showcase`                                                                       |
| **app**      | `app.pendi.io`      | `PKG=@pendi/web` · `APP_DIR=apps/pendi/web` · `PUBLIC_API_URL=https://app.pendi.io/api` · `PUBLIC_URL=https://app.pendi.io` |

Notes:

- **`PUBLIC_API_URL` is baked at build time** (`$env/static/public`) — it's a Build
  Arg; changing it means a rebuild of the `app` service.
- The nginx config in `Dockerfile.static` uses `try_files $uri $uri.html $uri/
/index.html`, which serves the prerendered pages (landing/showcase) **and** the
  SPA fallback (web) — so no separate SPA toggle is needed.
- `turbo build --filter=$PKG` builds the shared `@pendi/*` packages first (via
  `dependsOn: ["^build"]`); `svelte-kit sync` runs from the install `prepare` hook.
- **Mutable images need a cache-key bump, not a purge.** nginx stamps images
  `max-age=604800` with no `must-revalidate`, so a browser holding one never asks
  again for a week and no redeploy or CDN purge can reach it. For assets served
  from a stable URL whose bytes can change, the app appends `?v=<version>` from
  `AssetConfig.version` (`packages/ts/types/src/branding.ts`) and an admin bumps
  the number. It is deliberately a plain integer rather than a timestamp or hash:
  it has to be readable in a log, comparable at a glance, and typeable by a human
  in a hurry. Absent means "never bumped" and the parameter is omitted entirely.
  This reaches only URLs the app builds at runtime — an asset referenced from a
  static page's own HTML or CSS needs a content-hashed filename instead.

## 3. DNS & TLS

Point all four hostnames at the Dokploy host. Dokploy's Traefik provisions
Let's Encrypt certs per domain. `app.pendi.io` has two routers (the static app at
`/`, the API at `/api` with higher priority) — both under the one cert.

## 4. First deploy order

1. Bring up the **Compose** (data + API) and confirm the `api` healthcheck is
   green and SurrealDB has its volume.
2. Deploy the **app** static app with `PUBLIC_API_URL=https://app.pendi.io/api`.
3. Deploy **landing** and **showcase**.
4. Sanity-check: `https://app.pendi.io/api/auth/get-session` responds, sign-up
   email arrives via Resend, the app loads and talks to the API.

## Local dev note

The `/api` prefix also applies in dev — `.env`'s `PUBLIC_API_URL` is now
`http://localhost:3000/api`. If you have an existing `.env`, update it (and the
native app's `PUBLIC_API_URL`) to include `/api`, then restart.

**Event bus in dev.** `docker compose up` starts `rabbitmq` (creds `pendi/pendi`).
The management UI is at **http://localhost:15672** — handy for watching the bus
while developing: the `pendi.realtime` topic exchange, each API instance's
transient queue, and message rates. `RABBITMQ_URL` is set for you in compose;
running an API on the host instead uses `amqp://pendi:pendi@localhost:5672` from
`.env`. Leave `RABBITMQ_URL` unset to run bus-less (no cross-process live updates).

## Internal dashboards — private access

Three operator-only surfaces must **never** be on the public internet: the
**admin console**, the **RabbitMQ management UI** (`:15672`), and **SurrealDB** /
**Surrealist**. Put them behind a VPN or overlay network you control, so they're
reachable from your own devices only.

**[docs/PRIVATE_ACCESS.md](PRIVATE_ACCESS.md)** is the full guide, with
copy-pasteable recipes for **WireGuard + wg-easy** (fully free/libre, recommended)
and **Tailscale / Headscale** (`tailscale serve`), plus a Traefik IP-allowlist
alternative. All options are free; the primary ones are FOSS with no SaaS. The
short version: bind each operator port to `127.0.0.1` (or the VPN interface),
never `0.0.0.0`, and expose it to your devices through the VPN.

## Admin console (`apps/admin`) — internal tool

A separate, **god-mode** console: a NestJS API (`apps/admin/api`, served under
`/admin/api`, :3001) plus a SvelteKit SPA (`apps/admin/web`, :5174) that read/write
the **same** SurrealDB across every user. Every mutation is recorded in the
`admin_audit` table.

> ⚠️ This tool can read and modify every user's data. Treat it like a database
> root console: keep it on an **internal network / VPN / IP allowlist**, never on
> a public domain (see [docs/PRIVATE_ACCESS.md](PRIVATE_ACCESS.md)). The
> `ADMIN_EMAILS` allowlist is a second layer, not the only one.

**Auth model.** Admins sign in with their normal Pendi account. The admin API
validates that Better Auth session (it shares the API's `BETTER_AUTH_SECRET` and
SurrealDB) and authorizes only emails in `ADMIN_EMAILS` (empty ⇒ everyone denied).
Because admins log into the **main API** from the admin web's origin, that origin
**must** be in the main API's `CORS_ORIGIN` or Better Auth rejects the login with
`Invalid origin`.

### Local dev

```bash
# In .env:
ADMIN_EMAILS=you@example.com
CORS_ORIGIN=http://localhost:5173,http://localhost:5174,tauri://localhost,http://tauri.localhost

pnpm dev:admin        # admin-api :3001 + admin-web :5174 (or the compose services)
```

Open `http://localhost:5174` and sign in with an allowlisted account.

### Dokploy (production)

The admin **API** ships as a service in `docker-compose.prod.yml` (built from
`docker/prod/Dockerfile.admin-api`). It runs in-network and is **not routed by
default** — you must give it a domain and an IP allowlist. The admin **web** is a
static app deployed like the other frontends.

1. **Compose env** — in the Compose service's environment, set:
   - `ADMIN_EMAILS=you@example.com,teammate@example.com`
   - `ADMIN_CORS_ORIGIN=https://admin.pendi.io` (the admin web origin)
   - add the admin web origin to `CORS_ORIGIN` on the **main API**, e.g.
     `CORS_ORIGIN=https://app.pendi.io,https://admin.pendi.io,tauri://localhost,http://tauri.localhost`
     (without it, admin login fails with `Invalid origin`).

2. **Route `admin-api` (internal only)** — set a domain on the `admin-api`
   service (e.g. `admin.pendi.io`, **Path Prefix `/admin/api`**, priority above
   the static app) and attach an **IP-allowlist middleware**. The
   `docker-compose.prod.yml` block has ready-to-uncomment Traefik labels
   (`ipallowlist` on Traefik v3 / `ipwhitelist` on v2) — fill in your office/VPN
   CIDRs and cert resolver. The healthcheck hits `/admin/api/_health`.

3. **Deploy the admin web (Static / Dockerfile)** — new Dokploy app, Build Type
   = Dockerfile → `docker/prod/Dockerfile.static`, container port `80`, and Build
   Args:
   - `PKG=@pendi/admin-web`
   - `APP_DIR=apps/admin/web`
   - `PUBLIC_PENDI_API_URL=https://app.pendi.io/api` (where admins log in)
   - `PUBLIC_ADMIN_API_URL=https://admin.pendi.io/admin/api` (the admin API)

   Set its domain to `admin.pendi.io` at `/` and put it behind the **same IP
   allowlist**. Both `PUBLIC_*` are baked at build time — changing them means a
   rebuild.

4. **Verify:** from an allowlisted IP, `https://admin.pendi.io` loads, login
   succeeds, and `https://admin.pendi.io/admin/api/_health` returns
   `{"ok":true}`. From any other IP, both should be blocked at the edge.

**Routing recap (`admin.pendi.io`):** `/admin/api/*` → `admin-api` service
(higher priority), `/` → admin-web static app — both gated by the IP allowlist.
