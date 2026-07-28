# Pendi showcase

The maximalist cut — an awwwards-style scroll film. The page **is** a day:
on desktop it scrolls HORIZONTALLY, 05:30 → 23:00 left to right, with a
fixed timeline ruler along the bottom (the day's energy curve, hour ticks,
and a glowing marker carrying the current time). On mobile the same beats
stack vertically with the clock in the header.

One master progress drives everything — the WebGL shader sky (dawn → noon →
golden hour → dusk → night), the rain window, the ink color flip at dusk,
the ruler marker, and every panel's choreography run off the same keyframed
time table, so the sky can never disagree with the content. The beats: a
rigid timetable shattering ("A day is not a timetable"), the energy curve
drawing itself, typography sagging into the 2pm dip, a rainstorm that pours
BEFORE the indoor rescue appears, dinner docking beside Episode 12, and a
quiet starlit close. Lenis smooths the ride; custom cursor + magnetic CTA +
film grain on top.

Deliberately unoptimized — this one is for the memory, not the metrics.
The Lighthouse-friendly version lives in `../landing`.

## Deploy (Dokploy)

**Build Type = Dockerfile** → `docker/prod/Dockerfile.static`, build context =
repo **root**, container port 80, Build Args `PKG=@pendi/showcase` and
`APP_DIR=apps/pendi/showcase`. Cache headers come from
`docker/prod/static.nginx.conf`, shared with the other static apps.

`prefers-reduced-motion` gets a still mid-morning sky and fully static
content; the cursor and grain disappear on touch devices.
