# Pendi landing page

Fully prerendered SvelteKit marketing page — static files, no server.

## Deploy (Dokploy)

Dokploy's "Static" build type can't run a monorepo build, so this deploys as
**Build Type = Dockerfile** pointing at the shared static image:

- **Docker File:** `docker/prod/Dockerfile.static` (build context = repo **root**)
- **Build Args:** `PKG=@pendi/landing`, `APP_DIR=apps/pendi/landing`
- **Container port:** 80

That image builds the app with turbo and serves `build/` with nginx using
`docker/prod/static.nginx.conf`, which is where the `Cache-Control` rules live —
**not** in any per-app config. If caching behaviour needs to change, change it
there.

No environment variables required. Swap `APP_URL` in `src/routes/+page.svelte`
when the app domain changes.

### Cloudflare

The zone is set to **Caching → Configuration → Browser Cache TTL → "Respect
Existing Headers"**, and the headers above arrive at the browser intact —
`curl -sD- https://app.pendi.io/florasynth/textures/bark_color3.jpg` returns
`cache-control: public, max-age=604800` on a `cf-cache-status: HIT`.

Read the setting as a floor rather than an overwrite: the 4-hour default fills in
a value for a cacheable response that reaches the edge without a `Cache-Control`,
and raises a shorter origin `max-age` toward it. It does not replace a longer one,
and it does not apply to responses Cloudflare classifies `DYNAMIC`. Changing it
back would not silently drop these headers — it would lengthen the short ones,
which is the direction that hurts (`robots.txt` was pinned stale for 4 hours that
way once already).

## Performance notes

- Prerendered HTML (~17 KB) — content paints before any JS.
- No animation libraries: the energy curve is a self-drawing SVG path, reveals
  are one shared IntersectionObserver, the hero tilt is ~20 lines of rAF.
- Body text rides the system font stack; only Fraunces (latin subset, 36 KB,
  `font-display: swap`) ships for display type.
- `prefers-reduced-motion` disables every animation; dawn/dusk palettes follow
  `prefers-color-scheme`.
