# Pendi landing page

Fully prerendered SvelteKit marketing page — static files, no server.

## Deploy on Vercel

1. Import the repo, set **Root Directory** to `apps/pendi/landing`.
2. Everything else is read from `vercel.json` (build → `pnpm build`, output → `build/`).
   Vercel detects the pnpm workspace and installs from the repo root automatically.

No environment variables required. Swap `APP_URL` in `src/routes/+page.svelte`
when the app domain is live.

## Performance notes

- Prerendered HTML (~17 KB) — content paints before any JS.
- No animation libraries: the energy curve is a self-drawing SVG path, reveals
  are one shared IntersectionObserver, the hero tilt is ~20 lines of rAF.
- Body text rides the system font stack; only Fraunces (latin subset, 36 KB,
  `font-display: swap`) ships for display type.
- `prefers-reduced-motion` disables every animation; dawn/dusk palettes follow
  `prefers-color-scheme`.
