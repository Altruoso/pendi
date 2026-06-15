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

Each is an `adapter-static` SvelteKit build. Create a Dokploy **Static** app per
domain, all pointing at this repo, with:

| App | Build command | Publish directory | Build-time env |
|---|---|---|---|
| **app** → `app.pendi.io` | `pnpm install --frozen-lockfile && pnpm exec turbo build --filter=@pendi/web` | `apps/pendi/web/build` | `PUBLIC_API_URL=https://app.pendi.io/api`, `PUBLIC_URL=https://app.pendi.io` |
| **landing** → `pendi.io` | `pnpm install --frozen-lockfile && pnpm exec turbo build --filter=@pendi/landing` | `apps/pendi/landing/build` | — |
| **showcase** → `showcase.pendi.io` | `pnpm install --frozen-lockfile && pnpm exec turbo build --filter=@pendi/showcase` | `apps/pendi/showcase/build` | — |

Notes:
- **`PUBLIC_API_URL` is compiled into the app build** (it's `$env/static/public`).
  Changing the API URL means **rebuilding** the app static app.
- The **app is an SPA** (`adapter-static` with `fallback: index.html`) — enable
  Dokploy's **SPA / fallback to `index.html`** option for it so deep links work.
  Landing and showcase are prerendered (no fallback needed).
- `turbo build --filter=@pendi/<app>` builds the shared `@pendi/*` packages first
  (via `dependsOn: ["^build"]`); `svelte-kit sync` runs from the install
  `prepare` hook. If Dokploy's Nixpacks struggles with the pnpm monorepo, fall
  back to a tiny Dockerfile that runs the same build and serves `build/` (e.g.
  nginx with SPA fallback for the app).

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
