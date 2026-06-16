# Deploying Pendi on Dokploy

Production topology:

| Domain | What | How it's deployed |
|---|---|---|
| `app.pendi.io` | The app (SvelteKit SPA) | Dokploy **Static** app |
| `app.pendi.io/api/*` | The API (NestJS) | Dokploy **Compose** (`docker-compose.prod.yml`) |
| `pendi.io` | Landing page | Dokploy **Static** app |
| `showcase.pendi.io` | Showcase | Dokploy **Static** app |

The whole API is served under `/api` (`main.ts` → `setGlobalPrefix('api')`, Better
Auth at `/api/auth`), so the app and API share `app.pendi.io` with no path
rewriting — Traefik just routes `/api/*` to the API container.

---

## 1. API + data layer — Compose

Create a Dokploy **Compose** service from this repo using `docker-compose.prod.yml`.
It runs `surrealdb` (persistent `surreal-data` volume + the `files` cap for
avatars), `valkey` (persistent `valkey-data`), and `api` (built from
`docker/prod/Dockerfile.api`, `node dist/main`).

- **Environment:** paste from `.env.prod.example` (fill in `BETTER_AUTH_SECRET`,
  `SURREALDB_PASS`, `RESEND_API_KEY`, `MAIL_FROM`, optionally `ANTHROPIC_API_KEY`).
- **Domain:** on the **`api`** service set host `app.pendi.io`, **Path Prefix
  `/api`**, port `3000`, HTTPS. Give it a **higher priority** than the static
  app's `/` router so `/api/*` wins. (No path stripping — the API already
  serves `/api/...`.)
- **Volumes:** `surreal-data` and `valkey-data` are declared in the compose;
  Dokploy persists them. Back up `surreal-data`.

## 2. The three static apps

Each is an `adapter-static` SvelteKit build. Dokploy's **Static** build type can't
run a monorepo build (no place for a filtered build command), so deploy each as a
Dokploy **Application** with **Build Type = Dockerfile** pointing at the shared
`docker/prod/Dockerfile.static` (builds the one app, serves `build/` via nginx).

Per app — repo `pendi`, branch `main`, **Build Type: Dockerfile**, **Docker File:
`docker/prod/Dockerfile.static`**, **container port `80`**, and **Build Args**:

| App | Domain | Build Args |
|---|---|---|
| **landing** | `pendi.io` | `PKG=@pendi/landing` · `APP_DIR=apps/pendi/landing` |
| **showcase** | `showcase.pendi.io` | `PKG=@pendi/showcase` · `APP_DIR=apps/pendi/showcase` |
| **app** | `app.pendi.io` | `PKG=@pendi/web` · `APP_DIR=apps/pendi/web` · `PUBLIC_API_URL=https://app.pendi.io/api` · `PUBLIC_URL=https://app.pendi.io` |

Notes:
- **`PUBLIC_API_URL` is baked at build time** (`$env/static/public`) — it's a Build
  Arg; changing it means a rebuild of the `app` service.
- The nginx config in `Dockerfile.static` uses `try_files $uri $uri.html $uri/
  /index.html`, which serves the prerendered pages (landing/showcase) **and** the
  SPA fallback (web) — so no separate SPA toggle is needed.
- `turbo build --filter=$PKG` builds the shared `@pendi/*` packages first (via
  `dependsOn: ["^build"]`); `svelte-kit sync` runs from the install `prepare` hook.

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

## Admin console (`apps/admin`) — internal tool

A separate, **god-mode** console: a NestJS API (`apps/admin/api`, served under
`/admin/api`, :3001) plus a SvelteKit SPA (`apps/admin/web`, :5174) that read/write
the **same** SurrealDB across every user. Every mutation is recorded in the
`admin_audit` table.

> ⚠️ This tool can read and modify every user's data. Treat it like a database
> root console: keep it on an **internal network / VPN / IP allowlist**, never on
> a public domain. The `ADMIN_EMAILS` allowlist is a second layer, not the only one.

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
