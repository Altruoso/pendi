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

Both objections were right and the second one is now obsolete: the preference IS
in hand. It is stored (see below) and resolved against the same stylesheet the
app renders from, so there is still exactly one source of accent truth.

The first objection has not changed and is not weakened by any of this — a
colour VALUE still never travels on an agnostic path. What the embed's own edge
should do with a per-user accent is **bot-core's question, not this document's**,
and `packages/ts/bot-core/src/replies.ts` is where it gets answered; this package
neither knows nor cares what chrome a platform draws around a picture. All that
is settled here: whatever an adapter decides, it receives a SEMANTIC value and
maps it into its own palette, because a hex on `BotCard` would be the mistake
`limits.ts` exists to undo.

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

**No record at all means Dawn + Clementine** — app.css's `:root`, the palette a
first paint uses before any preference has been read. Note the thing this is not
claiming: a browser with no stored prefs does not land on Dawn, it runs
`defaults()` in `prefs.svelte.ts` and picks **Dusk on a dark OS**. Dawn is the
fallback because it is the stylesheet's own base block, not because it is what
any particular browser shows.

A record that says `system` with no `resolvedTheme` is a different case and
resolves to **`light`**, because `system` resolves to exactly light or dark on
the client and never to Dawn — answering Dawn would draw a theme that person's
own browser will never show them. A client that syncs `resolvedTheme` removes
the guess.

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

### Two colours a card must ask the theme for

The theme and the accent are chosen independently, so their product is a
combination nobody hand-tuned, and two of them bite:

- **`t.mark`, not `token('primary')`, for anything drawn IN the accent** on the
  card surface — a bar, a dot, a big numeral. `--primary` is tuned as a button
  fill with `--primary-foreground` on top of it; as a mark on `--background` it
  measures **1.73:1 for Honey on Sand** and 2.25:1 for Clementine on Sand,
  against WCAG's 3:1. `t.mark` is that colour moved in lightness only — same
  hue, same chroma, the smallest step that clears 3:1 — which is exactly the
  move app.css already makes by hand when it lifts five accents on the dark
  families. Where the raw accent already clears the bar it is returned untouched.
- **`t.edgeColor` and `t.containerEdge` for a card's outer edge.** `--border` is
  tuned for a surface on a known background; a card image lands on a surface this
  package cannot see, and Dawn's hairline is 1.29:1 against white. `t.edgeColor`
  derives a stronger edge from the theme's own foreground, and `containerEdge`
  carries the neobrutalist 2/4/4/2 so the style keeps the displacement that
  defines it instead of degrading to a thicker line.

`card-legibility.test.ts` measures both, plus every piece of type the reference
card draws, across all 98 theme × accent × style combinations. That file exists
because the package shipped `contrastRatio` as an export and never once pointed
it at its own output — and an unlogged-day track went out at 1.05:1.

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
POST /cards            →  CardImageRef   (authenticated; PendiClient.mintCardImage)
GET  /cards/{id}.png   →  image/png      (no auth — the id IS the auth)
```

Both routes are built — `apps/pendi/api/src/cards/`, two controllers in one
file because the guard is the only thing separating them. The on-device shell
answers `mintCardImage` with `serverOnly`, which is still correct: rasterising
is a server capability.

**Adding a card to `@pendi/card-images`'s registry does not make it mintable.**
`card-mint-policy.ts` is fail-closed: a kind must be either declared self-only —
an assertion that its spec carries nothing but the minter's own material — or
given a policy that verifies the minter's standing, and a kind in neither is
refused with a 400 naming that file. A card's `spec` arrives from the client, so
a card that names other people has no other moment at which anything can be
checked; the cost of the rule is one line per card, and the failure it prevents
cannot be undone once a link exists. The `watching` rule is already settled:
only an **accepted** member of the comparison whose consent is still **live**
may mint one, its rows may be attributed only to members **visible** to them,
and it must be drawn to their **own** spoiler frontier — so its spec must carry
`comparisonId`, `viewerId` and an `id` on every person in `people` for any of
that to be checkable.

Liveness and visibility are not read off the membership row. They are re-derived
per mint from the friendship or circle edge and the block list, through
`liveMemberIds` / `visibleMemberIds` in `comparison-audience.ts` — the same
functions every other comparison read goes through, called rather than copied.
That matters more at mint than anywhere else, and the reason is worth stating:
**every other read is retractable and a mint is not.** Unfriend somebody and the
next request stops serving them; a minted URL keeps working for its whole TTL,
and a proxy's copy of it keeps working forever (point 4 below). An `accepted`
row records that somebody once said yes, which is not the same fact as the
relationship still existing.

**What the server does not check, and what that costs.** It verifies who a card
draws and that the spec _claims_ the minter's own frontier — it
compares `viewerId` against the session. It does not verify the NUMBERS, because `spec`
arrives from the client and is stored verbatim, so a client setting `viewerId`
to itself while filling in another member's `furthest` passes. The exposure is
bounded: a member already holds every number honestly, since the server sends
them all and the CLIENT is what decides when to say them out loud
(docs/WATCHING-TOGETHER.md). But it is a real gap for anyone adding a card, and
it comes with an obligation — either a spec carries identifiers only and the
server derives what it draws, or `CardMintPolicy` grows a `verify` hook that
re-derives the covered set. Do not ship a card whose spec carries derived
numbers about other people until one of those holds.

**Every drawn row is now attributed to somebody the minter may name — but the
CAPTION above it is not.** The rule used to filter a `memberIds` list while the
picture was drawn from `people`, whose rows carried a display name and no id.
Both were fields of one client-supplied object, so the checked list and the
drawn array had no relationship at all: a spec could declare `memberIds: [self]`
and draw four rows carrying four real members' real positions, with the record
agreeing (#52). The list is gone. Every `WatchingCardPerson` carries an `id`,
the mint derives its checked set from those rows, and **no row can be drawn
without being checked** — not "the two sets are equal", since the picture caps
its rows and the check covers all of them. The general form is worth carrying to
the next card: **a check that reads a field ADJACENT to the one doing the work
checks nothing.**

**What that does not reach, stated plainly because it is easy to over-read the
paragraph above.** `people[].name` is free client text that nothing verifies, as
are `title` and `note`. A minter can therefore draw a row under their OWN id and
caption it with somebody else's name, and the served picture is
character-for-character what the old exploit produced: `… — you on 6, S on 3.`
The bound is the same one the numbers have — a minter can only draw what they
already hold, since a member legitimately holds every number in the comparison
and the CLIENT decides when to say them out loud
(docs/WATCHING-TOGETHER.md) — so an invented caption is a picture anybody could
have made in a drawing program. That is **forgery, not disclosure**, and forgery
is not something a consent filter can prevent: the caption is typed, not
fetched. What the id binding buys is that no unauthorized **identity** can ride
on a stored or served card, so a false caption is something the minter signed
with their own id rather than something the system vouched for. A card that
needs its captions to be true needs the server to supply them.

The id reaches the renderer and is drawn by nothing — asserted against both
surfaces a card has, the drawn strings and the `alt`. It is not stripped after
authorization, deliberately: a stored spec holding display names that resolve to
nobody is the exact shape the defect had, and **the row already carried these
exact ids** — `memberIds` was stored verbatim in `spec` like everything else, so
the stored identity set is identical before and after and the ids have merely
moved from a list into the rows. `RenderedCard.digest` covers them, which means
two cards that look alike but name different people get separate cache entries —
a lost hit rather than a wrong picture.

Two halves, and the asymmetry is the design. Minting is authenticated because
that is where the owner is decided; serving is not, because the surfaces that
need the picture — a chat client's embed, an image proxy — carry no session and
can never present one.

`id` is a 128-bit random token from a CSPRNG, minted by an authenticated action
and stored as a short-lived `card_image` row — `CardImage` in `@pendi/types`,
`DEFINE TABLE card_image` in `packages/ts/data/src/schema.ts`, indexed on `user`
and `expiresAt`, purged by `user` — holding the card kind, its spec, an
appearance snapshot, the owning user and an `expiresAt`. `CreateCardImageRequest`
is the mint DTO; it names neither the id nor the owner, because a client that
could name either could mint a link to somebody else's picture. The bytes are
rendered lazily on first request and cached by `RenderedCard.digest`, so a card
nobody looks at costs no storage.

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
3. **It expires** (24h default), and the row is purged with the account. The
   endpoint compares `expiresAt` on every request, so expiry is enforced whether
   or not anything sweeps; an hourly `@Cron` (`cards.sweeper.ts`) then deletes
   the dead rows, which is retention rather than access control. It matters
   because a `watching` spec names other people and their positions, and there
   is no reason to keep that after the link it justified has stopped working.
4. **Expiry does not retract what a proxy already took, and nothing can.**
   A chat platform re-hosts an embedded image on its own CDN; that copy is
   public, unauthenticated and outside our control for as long as the message
   exists. This bounds what the TTL is worth, and it is why a card is drawn to
   the asker's own frontier rather than to anyone else's.

   **It is not a warning to put in front of a user, because the bot cannot
   publish a card into a room.** Replies are ephemeral everywhere except the
   bot's own DM (`isEphemeral`, keyed on `BotDM` and failing closed), so running
   a command shows the picture to the person who ran it and to nobody else. The
   CDN copy only ever exists because a person deliberately forwarded the link or
   re-posted the image, which is their own act on their own message. A notice
   attached to every card would warn about something the command cannot do —
   and a notice about nothing is how people learn to read past them.

5. **Caching is safe precisely because the id is a capability**: the content
   behind an id never changes, so `Cache-Control: public, max-age=…, immutable`
   is correct and the origin is hit about once.

### What a caller does

Call `PendiClient.mintCardImage(CreateCardImageRequest)` and get a
`CardImageRef` back — `id`, `url`, `alt`, `expiresAt`. `appearance` is a
snapshot the caller supplies rather than something the endpoint looks up, so the
picture is drawn in the theme the viewer was actually in; a caller with none to
hand (a bot, a scheduled job) passes `DEFAULT_APPEARANCE` rather than guessing.

**A dead link answers a bare 404, and that is deliberate — but a caller can
still be helpful about it.** The route says nothing about why: expired, never
existed, and malformed are one identical answer, because any difference between
them confirms to a stranger that a guessed token was once real. A caller does
not need the route's help, though — `CardImageRef.expiresAt` came back at mint,
so a bot holding its own record can say "that card expired on Tuesday" out of
what it already knows, with the server telling nobody anything. That is the
sanctioned answer; the 404 is not going to get richer.

Then put the URL on `BotCardImage` with a `prominence` and the
`CardDefinition.alt` text, and — per bot-core's floor — say the whole thing in
`Reply.text` as well. The picture is an enrichment. A platform that cannot draw
it, a reader using a screen reader, and a fetch that times out must all still
get a complete answer.
