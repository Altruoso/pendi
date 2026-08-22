# Track B, batch 2 — durable reasoning lifted out of code comments

Material removed from source comments during the comment sweep that is worth
keeping, with the doc it belongs in. Nothing here is a decision to make; it is
prose looking for its right home.

## → `apps/pendi/landing/README.md` and `docker/prod/static.nginx.conf`

Both describe the Cloudflare zone's 4-hour default Browser Cache TTL as
overwriting EVERY `Cache-Control` the origin sends, with the nginx rules inert
until the zone is switched to "Respect Existing Headers". Both overstate it.
Measured against production on 2026-08-01 (every response carries
`server: cloudflare`, so the host is certainly proxied):

| path                                    | origin `Cache-Control`                   | `cf-cache-status` |
| --------------------------------------- | ---------------------------------------- | ----------------- |
| `/florasynth/textures/bark_color3.jpg`  | `public, max-age=604800`                 | HIT               |
| `/tree-studio/textures/bark_color3.jpg` | `public, max-age=14400, must-revalidate` | REVALIDATED       |
| `/tree-studio/`                         | `public, max-age=0, must-revalidate`     | DYNAMIC           |
| `/api/config/support`                   | none                                     | DYNAMIC           |

Two things follow:

- **The TTL is a FLOOR on what Cloudflare caches, not a blanket overwrite.** It
  raised the studio textures' origin `max-age=0` to 14400 and left the 604800
  that nginx sets on `/florasynth/` alone — which also means those nginx rules
  are live today, not pending a dashboard switch.
- **It does not touch a response Cloudflare classifies DYNAMIC**, which is what
  an extension-less JSON route is. `/api/config/support` ran without a
  `Cache-Control` at the time and its silence came back as silence rather than
  as four hours, while the equally-DYNAMIC `/tree-studio/` HTML kept its origin
  header byte for byte.

Source: the header block above `REVALIDATE` in
`apps/pendi/api/src/config/config.controller.ts`, which now cites this file.
