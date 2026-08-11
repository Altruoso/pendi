# Card images

Pendi drawn as a picture, by something that is not the person's own browser.

`@pendi/card-images` renders the design system to a PNG in Node — no DOM, no
browser — using the tokens `packages/ts/ui/src/lib/app.css` defines, resolved for
the theme, accent, style and typeface that person actually chose. A Discord
embed, a web share card and a transactional email are all callers; none of them
is the package's home platform.

## Why this exists

Every surface outside the app used to have two options: describe the data in
words, or draw a lookalike with hard-coded colours. `packages/ts/bot-core/src/replies.ts`
chose words, and said why — a colour on a card would be "a fact about Pendi's web
theme" on a platform-agnostic path, and the accent is a per-user preference that
"a bot rendering a card has no such preference in hand".

Both objections were right and one of them is now obsolete. The preference IS in
hand: it is stored (see below), and it is resolved against the same stylesheet
the app renders from. There is still exactly one source of accent truth. What has
not changed is the first objection — a colour VALUE still never travels on an
agnostic path. `BotCard` still carries no colour; the picture carries the theme,
and the embed's own edge stays the platform constant the adapter already holds.

## Where appearance is stored

`appearance_prefs:⟨userId⟩` — its own record, keyed by user, purged by user. The
shape is `AppearancePrefs` in `@pendi/types` (`src/appearance.ts`).

It holds exactly the four axes app.css keys off — `data-theme`, `data-accent`,
`data-style`, `data-app-font` — plus `resolvedTheme`, a derived mirror of what
`system` was showing on the device that last synced. Nothing else. The client
store (`prefs.svelte.ts`) owns a dozen other preferences that have nothing to do
with drawing, and this record deliberately does not become a second copy of it.

It is **not** a field on `OnboardingProfile`. That row is read on nearly every
request and is handed to the model as chat context; it describes a person's
hours, obligations and body. Chrome is not part of that description. The house
pattern for a small, separately-keyed preference record is `notification_prefs`,
and this follows it.

**Absent means Dawn + Clementine** — `:root` in app.css, i.e. what a browser that
has never stored a preference paints. A person who has never synced is not a
special case that needs its own look.

## Colour, without a browser

`src/theme-tokens.generated.ts` is the whole palette, generated from app.css and
re-derived on every test run by `theme-tokens.test.ts`. The table cannot be stale
while the suite is green, and the same test regenerates it
(`pnpm --filter @pendi/card-images tokens`) so there is no second generator to
fall out of step with the checker.

Values are stored **exactly as app.css authors them** and evaluated at render
time by `src/color.ts`, which implements the subset of CSS colour that app.css
and the chart models actually use: `var()` with fallbacks and `@theme inline`
aliases, `oklch()` with an alpha slash, `color-mix()` in oklab / oklch / srgb
with premultiplied alpha, hex and `rgb()`. It throws on anything else rather than
substituting black.

Storing pre-converted hex would be smaller and would be a second, lossy source of
truth: the accent lift, the style's derived edge and every `var()` a chart model
emits all depend on which theme is active.

## Fonts

satori reads TTF, OTF and WOFF, and not WOFF2. The app's `@fontsource-variable/*`
packages publish woff2 only — but the **static** `@fontsource/*` packages, same
project and same upstream, ship `.woff` beside every `.woff2`, one file per
weight. So this package depends on those and reads the `.woff` straight out of
`node_modules`: no conversion step, nothing binary in git, and no build stage that
can be skipped in a Docker layer. Per-weight static files also give real bold,
which a lone variable font registered at one weight would not.

Inter, Fraunces, Atkinson Hyperlegible, OpenDyslexic and Space Grotesk are all
SIL OFL 1.1; the files ship unmodified and unrenamed.

`apple` (SF Pro) is the one `data-app-font` value that cannot be honoured — it is
licensed to Apple's platforms and lives on the reader's device. It falls back to
Pendi's own pairing, not to some third typeface.

## Adding a card

A card is its own file exporting a `CardDefinition<Spec>` — a `kind`, a `size`, a
pure `draw`, and an `alt` that says in words what the picture says. Register it in
`src/cards/index.ts`; that one line is the only shared territory a new card
touches. A discriminated union of specs would put every card in the same
declaration and make two authors conflict on it.

`kind` is a wire value: it appears in served URLs and in every cache key, so it
may be added to but never renamed. `CARD_RENDER_REVISION` in `src/render.ts` is
the other half of that contract — bump it whenever a change alters how an
unchanged spec is drawn, or corrected cards keep serving stale bytes from every
cache that already has them.

## Serving the bytes

**The constraint that decides everything here:** `docs/BOT.md` requests
`permissions=19456` — View Channel, Send Messages, Embed Links, and explicitly
_not_ Attach Files. Uploading a file needs `ATTACH_FILES` (32768), and every
existing installer would be on the old grant. So a card image is referenced by
**URL** (`BotCardImage`) and never uploaded.

### The contract

```
GET /cards/{id}.png    →  image/png
```

`id` is a 128-bit random token from a CSPRNG, minted by an authenticated action
and stored as a short-lived `card_image` row holding the card kind, its spec, an
appearance snapshot, the owning user and an `expiresAt`. The bytes are rendered
lazily on first request and cached by `RenderedCard.digest`, so a card nobody
looks at costs no storage.

Rendering at request time, behind our own route, rather than uploading to S3 and
handing out a presigned URL: a presigned URL cannot be revoked before it expires,
and the endpoint is where expiry is actually enforced.

### The privacy story

A comparison card names people, so this is the part most likely to be got wrong.

1. **The URL is a capability, not an identifier.** Nothing in it derives from a
   user id, a comparison id or a timestamp, so it cannot be guessed or walked.
   The filename is `{id}.png` — never `{name}-vs-{name}.png`.
2. **It is a snapshot, not a live window.** The row stores what was rendered.
   Leaving a circle does not retract an already-minted card, and an old link can
   never leak anything _new_ — which a URL that re-queried live data would.
3. **It expires** (24h default), and the row is purged with the account.
4. **Expiry does not retract what a proxy already took, and nothing can.**
   Discord re-hosts embedded images on its own CDN; that copy is public,
   unauthenticated and outside our control for as long as the message exists.
   This is a property of posting a picture into a channel, not a defect in the
   scheme — but it must be said in the product copy rather than discovered.
   Sharing into a channel publishes to that channel, permanently.
5. **Caching is safe precisely because the id is a capability**: the content
   behind an id never changes, so `Cache-Control: public, max-age=…, immutable`
   is correct and the origin is hit about once.

### What a caller does

Mint a row, put the URL on `BotCardImage` with a `prominence` and the
`CardDefinition.alt` text, and — per bot-core's floor — say the whole thing in
`Reply.text` as well. The picture is an enrichment. A platform that cannot draw
it, a reader using a screen reader, and a fetch that times out must all still
get a complete answer.
