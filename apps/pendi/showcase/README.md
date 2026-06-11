# Pendi showcase

The maximalist cut — an awwwards-style scroll film. The page **is** a day:
05:00 → 23:00 mapped onto scroll. A fullscreen WebGL shader sky (three.js)
sweeps dawn → noon → golden hour → dusk → night; GSAP ScrollTrigger pins and
scrubs the beats (a 9-to-5 grid shattering, the energy curve drawing itself,
typography sagging into the 2pm dip, a rainstorm rescuing your run, dinner
docking beside Episode 12); Lenis smooths the ride; custom cursor + magnetic
CTA + film grain on top.

Deliberately unoptimized — this one is for the memory, not the metrics.
The Lighthouse-friendly version lives in `../landing`.

## Deploy on Vercel

Root Directory: `apps/pendi/showcase` — everything else comes from
`vercel.json` (build → `pnpm build`, output → `build/`).

`prefers-reduced-motion` gets a still mid-morning sky and fully static
content; the cursor and grain disappear on touch devices.
