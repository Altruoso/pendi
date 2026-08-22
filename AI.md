# Project Instructions

Common instructions for all AI agents and assistants working in this repository.
This file (`AI.md`) is the single source of truth; all agent-specific configuration
files (`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, etc.) are symlinks to it.

## Project

**Pendi** — an AI day-planning companion that learns your energy, rhythms, and
life, and builds a day actually worth living. See the product pitch in
[`docs/Pendi_Pitch.md`](docs/Pendi_Pitch.md) for full concept, tiers, pricing,
business model, and roadmap.

## Architecture

The connectivity and deployment model (hosted / self-hosted APIs, standalone BYOK and
on-device modes) and the full monorepo layout live in
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). Keep architecture detail there, not in
this file.

**Stack at a glance:** pnpm + Turborepo monorepo. `apps/pendi/{api,web,native}` —
NestJS API, SvelteKit web, Tauri native. `packages/ts/{types,client,app-core,ui}` —
shared TypeScript packages (`@pendi/*`). Rust crates live under `packages/rust/`.
`zod` and `sveltekit-superforms` are wired in from the start; shared versions are
pinned in the pnpm catalog (`pnpm-workspace.yaml`). Run `pnpm dev` / `pnpm build` /
`pnpm check` from the root.

## Provider-agnostic data shapes (required)

**Never hard-code a third-party integration's name into a data shape.** Types,
persisted rows, and API/DTO/client shapes must stay agnostic to which vendor
(billing provider, OAuth provider, storage backend, LLM vendor, store platform,
…) they carry, so a new provider is a **new value, not a schema change**. Pendi
is built to scale to many providers; the shape is the contract, and a leaked
brand name is debt every future provider pays.

- **Key a collection by a provider enum; never write one field per provider.**
  A single `provider` discriminant + a keyed map/list — `Partial<Record<Kind, T>>`
  or `Array<{ provider: Kind; … }>` — not `lastRcWebhookAt` / `dodoStatus` /
  `hadDodo`. Adding `stripe` should touch data, not the type. The canonical
  billing enum is `BillingProviderKind` (`@pendi/types`); `NormalizedSubEvent`
  and `WebhookHealthRow` are the reference-correct patterns.
- **Model the axis, not the brand.** A store's `productId` keys off a platform
  (`ios`/`android`), not `appstore`/`playstore`; a management route keys off
  `ManagementPlatform` (`web`/`ios`/`android`). Don't conflate "which provider"
  with "which platform".
- **No brand token in a hardcoded branch, wire enum value, or SurrealQL column.**
  Prefer `isPaidProvider(kind)` / a `PAID_PROVIDERS` set over
  `source !== 'dodo' && source !== 'rc'`; name events for the concept
  (`store_transfer`, not `rc_transfer`).
- **Where a brand name IS legitimate:** the provider enum itself; the adapter
  class / `*.provider.ts` internal payload types (they exist to speak one
  vendor's dialect); env var names; and the registry keyed by the enum. The
  brand lives at the edge (the adapter), never in the shared shape it normalizes
  into. When in doubt, ask: "does adding a provider force a type change here?" If
  yes, it's pollution — key it by the enum instead.

## Comments & Self-Documenting Code (required)

**The code says what it does; a comment says only what the code cannot.** Names,
types and small functions carry the meaning. A comment that restates them is not
free — it is a second copy of the truth that no compiler checks, no test fails
on, and no reviewer diffs, so it rots into a confident lie while the code beside
it stays right. Prose is the most expensive thing you can put in a source file.
Spend it only on what the reader cannot recover from the code, and spend it in a
line or two. The rule, concretely:

- **Never explain an abstraction you are only USING.** How `ResponsiveModal`
  picks its variant, why `keyboard.ts` re-asserts an inset, what the nav pill
  does with `--sysnav-inset-bottom` — those are their own files' contracts, and a
  call site that restates one creates N copies that all go stale the day the
  contract moves. The reader who needs it can open the file; the reader who
  doesn't was never served by a paragraph. Name the module or say nothing.
- **A comment describes the code, never its history.** No "previously we branched
  on `cw < 150`", no "this used to be hand-kept and drifted", no "fix for the
  159 px wrap". The diff and the commit message already own that story, and they
  stay true because nobody has to maintain them. A file that narrates its own
  past teaches the next reader a version of the code that no longer exists.
- **Never restate the next line.** `// set the user's name` above
  `user.name = x` is noise. If a line needs translating into English, the line is
  the problem.
- **Cut what made the comment necessary, not just the comment.** A paragraph
  explaining a dense expression is a request for a named intermediate; a banner
  splitting a file into `// ---- Helpers ----` is a request for a second file.
  Prefer the rename, the extraction, the type — those the compiler keeps honest.
- **A module header is a few lines: what this is, and the doc of record.**
  `docs/SCHEDULING.md`, `docs/COMPARISONS.md`, `docs/BOT.md`, `DESIGN.md` and
  their siblings are where design reasoning belongs, and a link to one stays true
  because the doc is maintained. An algorithm narrated at the top of a file is a
  spec nobody updates — put it in `docs/` and point at it.
- **Exported API gets the same rule, not a JSDoc exemption.** A shared package's
  public symbols are still code, and `isPendingFor(c, userId)` needs no paragraph.
  But the bound is what a comment DOES, not how long it is. One that merely
  disambiguates a name gets one line — a unit, a coordinate space, an ordering
  guarantee, a range. One that states an invariant the caller must uphold, or what
  an ABSENT field means on the wire, earns the sentences it takes to say precisely,
  because a wire contract carries obligations no compiler checks and no test on
  this side of it can fail. What never stays is the ARGUMENT for the rule: that
  belongs in the doc of record, with the type pointing at it.
- **Where a comment IS the right answer:** a WHY the code cannot show. A platform
  bug and its workaround (Android's WebView reporting
  `env(safe-area-inset-bottom)` as 0); an invariant the caller must uphold; a
  deliberate deviation that reads as a mistake; an issue link; a
  `@ts-expect-error` justification; a `TODO` with an owner; a license header; a
  generated-file marker. These are load-bearing — they are what stops a future
  change from reintroducing a real failure. Keep them, and keep them short.

When in doubt, ask: "if I delete this, what does a reader lose that they could
not have worked out?" If the answer is nothing, it was never documentation — it
was narration.

## User-Facing Copy Names the Outcome, Never the Mechanism (required)

**A person reads Pendi's words to learn what happened and what they can do next
— never to learn how Pendi is built.** Where a file is stored, that a link is
presigned and expires while the bytes behind it do not, which queue a job sits
in, how often something syncs, what a token is: those are our problems, and
naming them in product copy hands the reader a fact they cannot act on and did
not ask for. It also ages badly — copy that describes today's implementation is
wrong the day the implementation changes, and nothing fails when it does. This
holds everywhere words reach a person: the app, the bot, emails and
notifications, empty states, and the message on a thrown error. The rule,
concretely:

- **The test is whether the reader could act differently.** "Your card is
  ready" is the outcome; "the link below expires in 24h, but the copy in that
  chat doesn't" is the mechanism. If knowing it changes nothing they would
  choose or do, it does not belong in front of them.
- **No infrastructure nouns.** No bucket, CDN, presigned URL, cache, queue,
  worker, cron, webhook, retry, index, or sync interval. The user did not choose
  our storage and cannot fix our queue. Say what they have, or what they can do.
- **An error says what to do next, not what failed.** "Token expired", "session
  invalid", "claim rejected", a bare HTTP status, or an internal id in a
  message tells somebody they have hit a wall without telling them where the
  door is. Where the server explains itself in words meant for humans, pass
  those through; otherwise say what to try.
- **Never surface an internal identifier**, a table or collection name, a wire
  enum value, or a vendor the user never chose. A billing or storage provider is
  an implementation detail of a thing the user bought from _Pendi_.
- **First ask whether the thing can even happen.** A disclosure about something
  the product does not do is worse than silence: it puts a scary sentence in
  front of somebody who did nothing to earn it, and it teaches people to read
  past notices, so the one that matters gets skipped too. The bot's card notice
  was exactly this — it warned that a shared picture could not be unshared, on
  replies that are ephemeral to everyone but the person who ran the command. A
  warning nobody can act on is not caution, it is noise.
- **Where a consequence really is the user's, say the consequence — never the
  machinery.** Some facts change what a reasonable person would do, and those
  stay: what a delete erases and from where; what leaves the device in hosted,
  self-hosted, BYOK and on-device modes; what a shared link exposes and to whom.
  State the consequence and stop — the reason it is true is ours to know.
  **Privacy, legal and safety disclosure is never what this rule trims**, so
  when one is in question, check what the product actually does before cutting
  OR keeping: the answer decides which of these two bullets applies.

When in doubt, ask: "would this sentence still be true, and still worth saying,
if we rebuilt the whole thing behind it tomorrow?" If it would not survive the
rewrite, it was never about the user.

## Design & Product (required reading for any UI work)

The visual and product direction lives in [`DESIGN.md`](DESIGN.md) and
[`PRODUCT.md`](PRODUCT.md). Pendi should feel **welcoming, warm, and comfy** — a
companion for a healthy, holistic, productive day — while staying calm and
professional. Follow them for any UI change. In short:

- **shadcn-svelte is the component vocabulary.** Use it wherever a component fits;
  don't hand-roll what shadcn covers. Components live in `@pendi/ui`; add more with
  `pnpm --filter @pendi/ui add <component>`. The design system (Tailwind v4 tokens,
  warm theme presets, energy/kind color language) is `@pendi/ui`'s `app.css`, imported
  by the apps via `@pendi/ui/styles`.
- **Modals are platform-aware: never a bare `Dialog` for an add/create/edit/settings
  surface.** Use the shared `ResponsiveModal` (`@pendi/ui/responsive-modal`) — the
  single adaptive modal — which renders a centered `Dialog` on desktop
  (`min-width: 640px`), a drag-to-dismiss bottom `Sheet` (padded clear of the system
  nav bar) on phone/mobile-web, and a real native liquid-glass sheet on iOS when given
  a stable `id` + native `rows`, all from one bound `open` — every variant height-capped
  and scrollable, so tall forms never overflow. Don't add a second modal component or a
  bespoke native sheet; extend this one (the iOS bridge is registered by the app shell
  through `@pendi/ui/native-sheet`). Pass `title`/`description` props and the body as
  children (don't re-add `Dialog.Header` or a per-modal `max-h`), and `headed={false}`
  when the body renders its own header. Reserve bare `Dialog` for passive confirm/detail
  popups, never input surfaces. When a modal grows tall, group its controls into
  collapsible sections (`@pendi/ui/collapsible`, the Life-tab pattern) rather than
  letting it scroll into a wall.
- **Mobile bottom-edge chrome must clear the system nav bar.** Android's WebView reports
  `env(safe-area-inset-bottom)` as **0** for the 3-button nav bar (unlike iOS's home
  indicator, which it does report), so the native shell publishes the real inset as the
  `--safe-area-inset-bottom` CSS var via `tauri-plugin-safe-area-insets-css` — imported
  native-only in the native `+layout.svelte` (it polls for Tauri, so never import it in
  web/app-core). Pad any bottom-pinned surface (bottom `Sheet`s, footers, the chat
  composer, the nav pill) with `var(--safe-area-inset-bottom, env(safe-area-inset-bottom))`,
  never bare `env(...)` — WebKit ties `env(safe-area-inset-bottom)` to the keyboard (0 while
  the keys cover the home indicator, inflated by them while they animate away), so a raw
  probe of it reads a keyboard-sized number and strands whatever padded by it. Three bottom
  vars live on `<html>`: `--safe-area-inset-bottom` (real OS bar height — the plugin
  publishes it and zeroes it while the keyboard is open, and `keyboard.ts` then OWNS it
  across transitions: it caches the value from a quiet moment, clamps it to a plausible bar,
  and re-asserts it so nothing is ever left reading an inflated `env()`), `--kb-inset-bottom`
  (how far a bottom-anchored element must lift to sit above the keyboard — NOT the keyboard's
  height: it is 0 when WebKit pans the page instead of shrinking the viewport, so never
  decide "is the keyboard open" from it; that is the `keyboard` store in app-core, driven off
  the true occlusion), and `--sysnav-inset-bottom` (the space the floating nav pill occupies —
  set BY the pill, so UNSET wherever the pill is hidden, the on-screen keyboard included;
  use it only to clear the pill, never the OS bar). A composer that rides above the keyboard
  uses `max(var(--kb-inset-bottom,0px), calc(var(--safe-area-inset-bottom,env(safe-area-inset-bottom)) + 0.5rem))`
  — the breath belongs INSIDE the bar term, since that term goes to 0 while the keyboard is
  up and the lift can be 0 in the panned case.
  A fourth var mirrors this at the TOP: `--app-chrome-top`, the height of the in-flow
  chrome the shells render above the page (today the verify-email banner), published BY
  that chrome (`AppChromeTop`, measured with a ResizeObserver) exactly the way the pill
  publishes its own inset. Every viewport-fit surface (one that sizes itself to the
  viewport so the page stops scrolling) must subtract it, e.g.
  `h-[calc(100dvh-var(--app-chrome-top,0px)-env(safe-area-inset-top))]`; it is 0 when
  nothing is showing and unset where the shell drops the chrome, so the fallback is the
  no-chrome height to the pixel. Subtract it unconditionally: "the shell hides the chrome
  on this route" is never a reason to skip it, because the two shells gate chrome
  differently (web matches an EXACT `authRoutes` list, native matches path prefixes), so a
  route exempt on one is often not exempt on the other.
  The nav pill is container-driven: the shells set `showNav` (hidden on immersive chat
  conversations `/social/f|c/*`) and the app shell suppresses it while a modal is open
  (`overlay.open` from `@pendi/ui/overlay` → `<NavPill suppressed>`); the pill component
  itself stays dumb. The Pendi AI chat lives as the Life tab's default sub-tab
  (`/life`, sub-tab `pendi`); the Social tab (`/social`) is people-only (DMs + circles),
  and `/social/pendi` just redirects into Life.
- **Theming** is two axes on `<html>`: `data-theme` (dawn | dusk | light | dark) and
  `data-accent` (clementine default, …), applied client-side from `pendi_prefs`.
- **Calendars / scheduling** are built on `@internationalized/date` + the shadcn
  Calendar primitives (never raw `Date` math for user-facing dates), composed into
  presentational components in `@pendi/ui` (e.g. `day-plan-calendar`). This mirrors the
  sibling project hazyquill's approach.
- Warm, encouraging tone — no streaks-as-pressure, guilt, or manufactured urgency.

## AI Is a Feature, Never a Gate (required)

**No feature may be locked behind the LLM layer.** Every capability must have
sensible defaults and a manual form/UI path; AI is an accelerator on top —
an optional way to fill the same form faster — never the only door. The rule,
concretely:

- Every LLM tool performs an operation the user could perform by hand through
  a form or button. If a tool exists with no manual equivalent, that is a bug:
  build the form.
- Prefilled/preset data (exam catalogs, suggestions, classifications) is a
  convenience that PREFILLS an editable form — never a final answer. Presets
  go stale; users correct them; the user's edit always wins and remains
  editable later.
- Deterministic behavior (engine, defaults, quotas, placement) must be
  complete and useful with zero AI keys configured. AI refines copy, converts
  natural language to structured input, and suggests — it never owns a
  capability.
- LLM tools live one-per-file as `*.llm.tool.ts`, accepting structured input
  that maps 1:1 to the manual form's fields, so the two paths can never
  drift apart.
- **One sanctioned exception — Pendi's `understanding` (its "system bio").**
  Pendi's own self-authored notes about the user (Life › You → "Pendi's read on
  you") are AI-only by nature: no key, no chat, nothing to author. This is NOT a
  gated capability — the user loses no feature, because it is Pendi personalizing
  itself, not a user task. Every note stays visible and user-editable/deletable,
  and the structured fields the AI offers to fill from it (`set_about_you` /
  `set_essentials` / `set_focus_style`) all keep their manual forms. It is also the
  single mutating tool (`update_understanding`) exempt from the pre-commit confirm
  gate — it changes no plan and no canonical record. "No user capability behind the
  LLM" holds; only Pendi's private read of the user is AI-authored.

## Commits & AI Attribution (required)

**AI is never to be attributed in commits.** Do not add `Co-Authored-By` lines for
any AI tool, do not mention Claude/Codex/Gemini/Copilot in commit messages, and do
not add "Generated with AI" trailers.

In today's sea of internet slop, nobody cares _which_ AI someone used — what matters
is _who_ is filtering that slop and whether they are doing it correctly. AI is a
tool, not a colleague you can point to and blame. The human author owns every commit
and is accountable for it. Write commit messages as the author, full stop.

## Multi-System Prompts (parallel agents + adversarial review)

When the developer asks for changes to **different systems in the same prompt**, the
master agent parallelizes instead of working through them serially. This is the
DEFAULT for a compound prompt, not an optimization to reach for when a task looks big.

- **One agent per system, each in its own git worktree**, branched from the branch
  under work (not from `main` unless that is the branch under work), with
  non-overlapping file territories so the merge stays conflict-free. State each
  track's territory AND its **hard contracts** — the shared fields and exported
  signatures it may not change because a sibling track is reading them right now — in
  the prompt itself. A track that disagrees with a contract must stop and say so, not
  change it and hope.
- **Every track gets a one-paragraph statement of its intended effect on the
  product**, written before implementation starts. This is not decoration: the
  reviewers judge the work against it rather than against what they would have built,
  and the merge agent resolves conflicts with it. A track whose intended effect cannot
  be stated in a paragraph is not yet scoped.
- **Adversarial review in a loop, two adversaries per round, distinct lenses.** One
  reviews **technical** correctness — does it fix the verified failure, what regresses,
  are the new tests real, does the COMPOSITION work and not just the unit. The other
  reviews **vision** correctness — DESIGN.md, PRODUCT.md and the rules in this file,
  comment and copy truth, scope discipline. **The exit condition is zero findings from
  BOTH**; anything else is another round with every finding fed back to the
  implementing agent. That agent may reject a finding it believes is wrong, but must
  say so explicitly, so the rejection goes back to the reviewers instead of quietly
  disappearing.
- **A comment is not how a track answers a finding.** This loop has a failure mode
  that runs one way only: prose is the cheapest thing an implementer can add under
  review, so a round spent justifying the code in a new paragraph closes the finding
  and leaves the file worse. Excess narration is itself a **vision finding** (see
  "Comments & Self-Documenting Code") — a reviewer who accepts an essay as the answer
  to "why is this right?" is not holding the line, and an implementer answers by
  making the code obvious or by saying nothing.
- **Tell the reviewers that an empty findings array is the correct answer for work
  that is actually right.** Without that line they invent findings to look thorough,
  and every track burns its round cap on nits.
- **Cap the loop at three rounds** and surface anything still contested to the
  developer rather than looping forever. A contested track is held OUT of the merge
  tournament — nothing gets merged on a timer.
- **Rebuild/restart the dev containers** (packages-watch first, then api/web) so the
  developer can review the result running live, and report what changed per system.
  `docker restart` leaves the previous ready-marker in place, so check its **mtime**
  rather than its existence — a stale marker is how a rebuild reports a false green.

### Which model runs which role

**Fable plans and reviews; Opus writes the code.** A spawned agent inherits the
master agent's model unless it is told otherwise, so state the model explicitly on
every call — `model: 'fable'` / `model: 'opus'` on `Agent`, `opts.model` on a
workflow `agent()`. Leaving it off is how every role silently ends up on one model.

- **Fable — the roles that judge code without writing it.** Scoping the work (the
  track split, territories, hard contracts, each track's intended-effect paragraph,
  the merge bracket), and **both adversaries in every review round**, technical and
  vision alike. Also the round-cap call: whether a track is clean, contested, or
  going again.
- **Opus — the roles that write code.** The foundation wave, every track
  implementer, and every merge agent. A merge agent is an implementer, not a
  reviewer: it resolves conflicts, runs the checks for every package either branch
  touched, and fixes what breaks on the winning branch.
- **A reviewer that wants a change still does not make it.** The finding goes back
  to the Opus agent that owns the branch, exactly as the loop above requires —
  splitting the models does not split the territories, and a Fable adversary editing
  the tree it just reviewed removes the second pair of eyes the loop exists for.

### The merge tournament

Do not fan every branch into the working branch at the end. Merge them **against each
other, pairwise, as they finish**: the first two tracks to come back clean merge into
one branch, the winner re-enters the queue, and it repeats until a single branch
remains. That last branch is the one that merges into the working branch.

Two reasons this beats a fan-in:

- **Integration failures surface early, and in pairs.** A fan-in discovers every
  cross-track problem at once, at the end, with three authors' changes tangled
  together. A tournament finds each one inside a merge of exactly two known things.
- **It never waits on the slowest track.** Merging starts the moment any two are
  ready, so the tournament runs concurrently with the tracks still looping.

The merge agent is given **both branches' intended-effect paragraphs alongside the
code**, and that is the part that matters. A conflict between two tracks means someone
crossed a territory line; resolving it mechanically — taking one side, or keeping both
hunks — is how a merge silently reverts half of a fix. Resolve it by understanding what
each side was FOR.

And the standing instruction to every merge agent: **the two changes were verified in
isolation, so verify them together.** Ask specifically what the combination does that
neither did alone. A supply-side change and a consumer-side change can each be correct
and still compose into something broken — precisely the class of bug that the territory
split makes invisible to the per-track reviewers, because neither of them can see the
other half. Run the checks for every package either branch touched, against the merged
tree, and fix what breaks on the winning branch rather than reporting a green result
nobody observed.

### The foundation wave: shared files land BEFORE anyone forks

(Unrelated to "AI Is a Feature, Never a Gate" above — that rule is about never
locking a capability behind the LLM. This is about sequencing a merge.)

Some files are touched by every track — the `packages/ts/types/src/` barrel plus
whichever domain file beside it a new shape belongs in, the schema string in
`packages/ts/data/src/schema.ts`, the purge lists, `docs/`. If tracks fork before
those settle, every branch edits the same lines and the merge is exactly the
conflict the territory split was meant to avoid.

So when work needs shared vocabulary, run a **foundation wave first**: one
agent, no parallelism, merged into the integration branch before any worktree
is created.

**The foundation wave is explicitly authorized to create the shared material
the tracks will need, and is expected to** — not to defer it as somebody's
later problem:

- **Types, enums and entity schemas**, keyed by an enum so a new variant is a value
  and not a schema change (see "Provider-agnostic data shapes").
- **`DEFINE TABLE` / `DEFINE INDEX`** for every new entity, plus its rows in the
  deletion purge. Production SurrealDB serves only DEFINEd tables; the dev stack
  does not enforce that, so an undeclared table passes locally and fails in
  production (see #174, which fixed three tables warning on every prod sweep).
  The schema is also one contiguous string literal that several worktrees cannot
  append to independently. Two rules that go with it: a user-owned table needs a
  `user` column and must be purged by it — purging through a parent row leaks
  every orphan, permanently — and SurrealDB will not use a composite index whose
  second column is a nested path, so denormalize a top-level scalar beside the
  object, the way `project_step` stores `projectId`.
- **Request DTOs** (`Create*Request` / `Update*Request`) for every new entity. These
  are the shared contract between a manual form and its LLM tool — "AI is a feature,
  never a gate" requires the two to map 1:1, and they can only drift if each surface
  invents its own shape.
- **Docs**, including reconciling any science-of-record document the new types
  contradict. Shipping a foundation whose docs disagree with its types hands every
  branch a false spec.

Rules that make a foundation wave safe:

- **Additive by default.** Existing rows must parse unchanged. Adding a
  `.default()` to a NEW field on an EXISTING entity makes it required on the
  inferred output type and breaks every construction site — use `.optional()`
  there and document what absent means. (`.default()` stays correct on new
  entities and new schemas, which is most of the file.) And state the fallback:
  a field whose absent case the foundation leaves unstated gets its default
  decided by whichever track reads it first.
- **Beware refinements on entity schemas.** `.refine()`/`.check()` make `.omit()` and
  `.partial()` THROW at module evaluation, which takes the API down at import and is
  invisible to `tsc`. Prefer a discriminated union, or a free predicate the DTOs call.
- **It gets the same two-adversary review as any other track, and needs it
  most** — a defect here propagates into every branch that forks from it. **No
  worktree is created until both adversaries come back clean on it.**
- **Prove back-compat, never assert it.** If the work claims a new
  representation reproduces an existing one losslessly, it ships a test that
  enumerates the live branches it must reproduce — and the strong form
  (distinctness/injectivity) where the property allows, not hand-picked cases.
  An author is the last person able to audit their own losslessness claim; that
  is what the adversaries are for.
- **Do not silently drop a checklist item.** If implementation shows a specified
  field or approach is wrong, say so in the thread and get agreement; changing the
  contract inside a commit message is how a downstream track ends up implementing
  against a field that no longer exists.
- **State in the hand-off** anything that would break a branch already forked from an
  earlier revision of the foundation.

## MarkItDown Preprocessing (required)

Before reading or reasoning about any non-text source file (PDF, DOCX, PPTX, XLSX,
images, audio, HTML, CSV, JSON, XML, ZIP, EPUB, and other formats MarkItDown
supports), **always preprocess it through [MarkItDown](https://github.com/microsoft/markitdown)
first** and work from the resulting Markdown. Do not attempt to parse these binary
or rich formats directly.

```bash
markitdown path/to/source.pdf -o path/to/source.md
```

Save the generated Markdown alongside the source (same directory, same basename,
`.md` extension) so it can be reused and version-controlled.

MarkItDown is installed via pipx:

```bash
pipx install 'markitdown[all]'
```

Supported file types that **must** be preprocessed with MarkItDown include:
PDF, PowerPoint (PPTX), Word (DOCX), Excel (XLSX/XLS), images (EXIF + OCR),
audio (EXIF + speech transcription), HTML, text-based formats (CSV, JSON, XML),
ZIP archives (iterates contents), YouTube URLs, EPubs, and Outlook (MSG) messages.
