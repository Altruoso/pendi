# Track C relocations — `packages/ts/bot-core/` and `apps/discord/`

Blocks lifted out of source comments during the comment sweep. Each is written
as the prose it should become; the merge agent folds them into the named
document, at the named place. Nothing here is new claim — every paragraph was
already in the repo, in a file header or a JSDoc block, where the person writing
the next command would never look for it.

---

## → `docs/BOT.md`, new section **"How the bot sounds"**

Place it immediately BEFORE `## The command surface`. It is the doc of record
for `packages/ts/bot-core/src/copy.ts`, which now cites it by heading in its own
four-line header, and for every string any adapter adds.

<!-- BEGIN docs/BOT.md § How the bot sounds -->

## How the bot sounds

Every user-facing string the bot can say lives in one file,
`packages/ts/bot-core/src/copy.ts`, and it is one file because **tone is
reviewable only in aggregate**. Read top to bottom it should sound like one
calm, warm person — not nine handlers each improvising. Splitting it per command
would make each string locally defensible and the whole thing nobody's problem.

The rules it is written against are PRODUCT.md ("warm, calm, quietly capable…
never nags, shames, or manufactures urgency") and DESIGN.md's "show, don't
tell": copy earns its place by helping somebody ACT. Beneath those sit the
habits that keep it honest, and they are the ones worth stating, because each
one names a rewrite that would look like an improvement.

**Nothing is scored.** No streaks, no "you're behind", no red. A missed day is a
normal part of a human life and the bot never mentions it unprompted. This is
enforced structurally where it can be: nothing in the side-by-side section ranks
anybody, there is deliberately no string for "ahead", "behind", "first",
"leading" or a place number, and no template takes two people's numbers at once
— each function is handed ONE person's position and can therefore only describe
one person. Where a judgement is available and simply refused, the refusal is
the point: Pendi computes a `health` for every project ("at-risk", "behind") and
the bot prints steps-done-over-steps-total instead, because the count is a fact
and "behind" is a verdict. Elapsed time gets the same treatment: the day
somebody last marked something is printed absolutely ("last on 3 Aug"), never as
"12 days ago", because a relative phrase is a count of days-since wearing a
friendlier face.

**An error says what to do next.** "Something went wrong" helps nobody. Where
the server explains itself, we pass its words through verbatim inside a warm
frame — the API's validation messages are written for humans and rewriting them
into vaguer copy loses the only useful part. A refusal names what WOULD have
worked rather than delivering a verdict on what was tried: the line that answers
an unparseable time teaches the whole grammar, and the one that answers a
too-distant date says the limit, because the useful reply to "in 9999 weeks" is
the number that would have been accepted.

**It never narrates its own mechanics.** Not "I called the tracker endpoint",
not "your session token expired" — those are our problems. The person hears what
happened to their day. De-underscoring a tool identifier
(`set_understanding_narrative` → "set understanding narrative") is this same
leak wearing a thin disguise, and a generic human phrase beats it.

**An act already done is confirmed, never corrected.** Two devices, one to-do,
and the person did the right thing both times. Every "already" string in the
file — a to-do already ticked, a step already done, a reminder already cleared,
a title already being counted, a disconnect asked for while disconnected — reads
as a confirmation, because the state they wanted is the state they have. The
same posture covers a lost compare-and-set race: the person did nothing wrong
and the state on screen is now correct, so the line is informative, not an
error.

**One word for one thing, and it is the app's word.** Three surfaces describing
one quantity three ways is how a reader concludes they are three quantities.
Concretely: the bound on Pendi AI use is a **limit** — the app says it, the
allowance card says it, and so does every bot string (`allowance` stays as the
name of the THING you have, and as the card's wire kind, which may never be
renamed; `limit` is the bound on it). Picking a finished project step back up is
**"Pick it back up"**, which is what `project-timeline.svelte` puts on both the
dropdown item and the button; the confirmation is then that verb in the past
tense, which is the pattern the whole file keeps ("Mark done" → "— done ✓",
"Clear" → `Cleared "X"`). A document's title is not the product's word for a
thing: "shared metric" names the ENTITY, while "Tracking together" and "Watching
together" — the app's own adjacent section headings — name the ARRANGEMENT, and
those are what a person meets.

**A select's placeholder is the most prominent string on the control somebody
actually touches**, so it names what the tap does. A picker whose rows navigate
says so ("Open a project"); a picker whose rows write says the verb they write
with ("Mark one done", "Pick one back up", "Pick the one you're in for"). Two
strings rather than one neutral word, because a picker only ever offers a single
verb at a time and naming it is free. Reusing a navigating placeholder over a
writing menu is the loudest copy on the control saying the one thing it does
not do.

**A truncated list admits it.** A list that shows twenty of sixty and says
nothing is a list somebody keeps scrolling for, and then searches again for.
Same for an empty answer that had a filter on it: telling somebody with forty
titles and no manga that their playlist is empty is untrue and sends them
looking for titles they know are there. And an empty bucket beside a full one
names the door to the full one — a person whose "in progress" shelf is empty is
one filter away from twelve titles they own, and a bot that says "nothing here"
without mentioning them has hidden their own playlist from them.

**Second person, always.** The bot is talking TO the person, and reading your
own name in a list of other people's is a small jolt every time.

**Nobody's absence is narrated.** A pending RSVP is somebody who has not looked
yet, not somebody who declined, so the bot counts who is in and never names who
is not. A circle where nobody has shared their free time gets a count and no
list of names — sharing is a switch each person flips, and reading out who
declined turns a preference into a scoreboard.

**Where a chat form would be a worse version of a form the app already has, the
bot points at the app.** Creating a tracker, breaking a project into steps,
answering a side-by-side invitation: each is a door onto the app rather than a
half-built version of it. That is the same rule as `AI.md`'s "AI is a feature,
never a gate" read from the other end — the manual door is the canonical one,
and the bot is a fast path to it, not a replacement for it. Answering an
invitation is the sharpest case: joining decides which of your own records you
offer and whether you take part or only read, and the one branch a bot COULD do
in a single tap — accepting as a watcher — is the branch that shares nothing of
yours, so offering only that would be a nudge toward it that nobody asked for.

<!-- END docs/BOT.md § How the bot sounds -->

---

## → `docs/BOT.md`, appended to **"How the bot sounds"** (or its own `### Saying when a window is`)

The window helpers are the one part of the copy layer with a repeatable bug, and
the bug is a wrong sentence rather than a crash, so it survives every test that
does not read the words.

<!-- BEGIN docs/BOT.md § How the bot sounds — windows -->

### Naming a window

`copy.ts` has two window helpers and they point opposite ways. `window(ahead)`
STARTS today — one day is today, two are today and tomorrow — so "the next 1
day" is not merely stilted, it is wrong about which day it means.
`pastWindow(back)` ENDS today — one day is today, two are today and yesterday.

**Pick by asking which direction the READ that produced the numbers went, never
by how the sentence sounds.** `/free`, `/hangout` and `getCircleAvailability`
are all lookaheads by construction; the single backward caller is
`compare.metricHeader`, whose window is built as
`from = addDays(to, -(WINDOW_DAYS - 1))`, so everything under that header has
already happened. Getting it backwards is not a typo, it is a reply that
describes the wrong fortnight — a future-tense header over a fortnight of
medians, beside a row saying "nothing logged in this stretch".

A heading over a window that spans both directions has one more rule: **always
name where the window STARTS.** `/releases` runs from `today − back` at midnight
to `today + ahead` at end of day, so **today is inside it whatever either bound
is**, and a heading that does not account for today contradicts the "N out now"
line directly beneath it. A past side does this for free ("since yesterday",
"the last 7 days" are spans ending now). Where there is no past side, the
heading has to say today itself — the whole of `back: 0` names today, rather
than `ahead === 1` being special-cased, so there is no corner where the heading
starts after the window does. Each side also says its own unit rather than
eliding onto the other's: "the last 1 day and the next 14" reads as fourteen
day.

<!-- END docs/BOT.md § How the bot sounds — windows -->

---

## → `docs/CARD_IMAGES.md`, appended to the section that already requires the notice to be "said in the product copy rather than discovered"

The doc states the requirement; this is the shape the copy took, and the three
things it deliberately does not do — each of which is a rewrite somebody would
otherwise make in good faith.

<!-- BEGIN docs/CARD_IMAGES.md -->

### The shape of the notice

`copy.card.publishes` is the sentence that satisfies this requirement, drawn on
every reply that actually carries a picture and never beside one that degraded
to words. Three things it is careful NOT to do:

- It does not say **"be careful"**. There is nothing careless about sharing a
  picture of your own week, and a warning tone makes an ordinary act feel like a
  risk.
- It does not say **"permanently" about the LINK**, which does expire. The
  permanence belongs to the copy the platform took, and blurring the two would
  be false in the reassuring direction.
- It names **no fix**, because there is none. This is a property of posting a
  picture into a channel, so the honest shape is a fact stated plainly and left
  with the person whose picture it is.

Where a card is drawn to a spoiler frontier, a second sentence
(`copy.compare.cardScope`) says the thing nobody would guess: the picture is
drawn to the frontier of WHOEVER ASKED, so a lid in it is a lid about that
reader and nobody else's, and anyone else looking at the same picture is reading
numbers gated to a spot that is not theirs. Which is exactly why the sentence
beside it says the chat keeps a copy.

<!-- END docs/CARD_IMAGES.md -->

---

## → `docs/BOT.md`, new section **"The reply model"**

Place it immediately AFTER `## The command surface` and before `### Why there
will be no `pause_focus` LLM tool`. This is the contract three command files
were each stating in their own header — `playlist.command.ts` said it longest,
and `hangout.command.ts` and `releases.command.ts` cited that copy — plus the
colour rule `replies.ts` argued at length above its own type. It is the doc of
record for `packages/ts/bot-core/src/replies.ts`, which now cites it.

<!-- BEGIN docs/BOT.md § The reply model -->

## The reply model

A `Reply` (`packages/ts/bot-core/src/replies.ts`) is what a command answers
with, and how that answer survives a platform that cannot draw it.

**Every reply carries `text` — ALWAYS, not "text when there's no card".** That
is the IRC floor: the poorest surface we are willing to serve still gets a
complete answer, so a reply is never a caption for a card that didn't render.
Everything else — a card, buttons, a select, a form, a picture — is an
ENRICHMENT a richer platform may draw instead, and `degrade` is the one place
that decides how each of them collapses. Writing a handler, the rule is: say the
whole thing in `text`, then add the affordances. If you find yourself writing
"see above" or "pick one below", the text is not carrying its own weight yet.
What survives a fold is always the INSTRUCTION and never the description — an
undrawable select becomes a numbered list plus the commands that pick each row.

### Where the answer lives, and why a FIELD is not a safe place for it

**`text` carries the answer, unless the answer is a list of rows.** A reply
whose answer fits one card — `/day`, `/free`, `/track list` — says the whole
thing in words and gives the card a title and a subtitle, nothing more. That is
not a bare heading over an empty box: a rich adapter folds the message text into
that card's description, so the person sees a titled card with the answer inside
it, and the poorest surface reads the same words with no card at all. A reply
whose answer is N rows gives each row its own card and lets `text` be a lead
line, because repeating twenty titles above twenty cards says everything twice
on any platform that draws both.

**Fields only ever carry what the words do NOT.** This is the half that is easy
to get wrong, and it is not a matter of taste: `degrade` clamps a card's rows to
`cardFields` and there is **no overflow path for them.** Cards past the limit
chain into `followUps`; fields past the limit are simply gone. So a day with
fourteen blocks rendered as fourteen fields loses four of them, silently, on any
platform reporting ten — which is every platform that supplies no limits at all.
A field is safe only for something the text is not carrying.

Nothing is lost by the poorest surface either way: `degrade` folds every card
into words at the `text` tier, posters and links included.

### A card says what it IS, and no proxy for that survives

`BotCard.role` is `answer` (the card IS the reply, so its words are its own) or
`entry` (the card is one row of a list, so `text` is the heading OVER it).
Absent means `answer`, which is what every card meant before the field existed.

**The card states it; a renderer never infers it.** A card's role is not a fact
about whether it happens to have a picture, and every proxy for it fails on the
day the list gets short — reading `image.prominence === "inset"` as "this is a
row" is true of a list whose rows carry posters and silently false of one whose
rows do not, and a carousel turns that rare failure into the ordinary case,
because every page IS a single row. A page holding one posterless title then
absorbs the whole list's heading as its own blurb, and the reader is told that
Frieren is called "In your playlist".

### A carousel of one, and when to reach for it

`/playlist list`, `/project open` and `/hangout list` each page ONE item, and
the reason is the same in all three: **with one card in view its buttons belong
to it and nothing else.** A shared button row over eight items can only ever
offer the verb most of them happen to share — so an anime gets `+1 ep`, a manga
gets `+1 ch`, and a game gets "Log hours" against the pursuit that counts it,
which no shared row could have offered at all. It is paging rather than
overflow, because cards past `limits.cards` chain into a follow-up message while
the BUTTONS stay on the first, putting an item's button on a different message
from the item.

`/releases` deliberately does NOT do this, and the contrast is the useful part.
"What aired since I looked" is a SCAN: the answer is the set, and the
aired-versus-coming split is most of the information in it, so a carousel of one
would hide exactly the overview the command exists to give. It holds several
rows and puts the per-row affordance in a SELECT instead — one row per item,
each carrying that item's own action, which is the shape `replies.ts` describes
for options that are data rather than verbs.

### Colour crosses as a NAME, never as a value

`Reply.accent` is a value of `AppearanceAccent` — the same `data-accent` axis
the app renders from — and each adapter maps that name into its own palette.
Three rules fall out of it:

- **Core never learns a colour.** A hex on a reply would be a brand constant
  sitting in the road every future platform has to walk down, which is the
  mistake `limits.ts` exists to undo.
- **An `accent` must be the accent of the appearance the reply's PICTURE was
  drawn in.** One value used twice, so a card image and the chrome around it
  cannot disagree. `cards.ts` is the only producer.
- **It sits on the REPLY, never on a card.** An accent is a fact about the
  PERSON, uniform across every card in one answer; a per-card slot is an
  invitation to tint rows by state, and a list whose rows each pick their own
  colour is a status board. These are comfort cues, not alarms.

**Absent is not "no colour" — it is "no opinion", and an adapter's own constant
answers it.** Today `cards.ts`'s `appearanceFor` returns `DEFAULT_APPEARANCE`
for everybody: the stored record exists (`appearance_prefs:⟨userId⟩`) but
nothing can read it yet, because `PendiClient` has no appearance method and the
API no appearance controller. So the field is carrying the SEAM rather than a
difference anybody can see; it starts differing the day that single lookup
lands. If a per-card tint is ever genuinely needed, energy and kinds-of-time are
the only candidates DESIGN.md names, and it arrives the same way this did — as a
semantic enum each adapter maps, never as a colour.

<!-- END docs/BOT.md § The reply model -->

---

## → `docs/BOT.md`, appended to **"### What the Discord adapter does with one"**

Two Discord facts the adapter is shaped by that the section does not yet state.
They were in `apps/discord/bot/src/render/renderer.ts` and
`discord/interactions.service.ts`.

<!-- BEGIN docs/BOT.md § What the Discord adapter does with one -->

**Nothing ticks.** A focus card's countdown is drawn as a Discord timestamp
(`<t:…:R>`), which the CLIENT renders and re-renders on its own — so a running
timer costs zero edits per second and keeps counting long after the process has
stopped thinking about it. The alternative, editing the message once a second,
spends the whole rate limit to say what one character already says and stops the
moment the process restarts. An edit happens only when the SESSION changed,
which the event bus says.

**Ephemeral everywhere except the bot's own DM.** The question is never "is this
a server?" but "is anyone else in the room?", and exactly one Discord context
answers no. The test is `context === BotDM` and **not `inGuild()`**:
`inGuild()` is false for a bot DM _and_ for a group DM _and_ for a friend DM the
bot was carried into by a user install, so using it publishes somebody's `/day`
to a room full of their friends. It fails CLOSED — `context` is nullable, and an
unrecognised context is not a bot DM, so it gets privacy it may not have needed
rather than exposure it did. In the one non-ephemeral place privacy means a REAL
message: fetchable and editable for as long as it exists, which is why a focus
card in a DM keeps updating past the fifteen minutes an interaction webhook
lives.

<!-- END docs/BOT.md § What the Discord adapter does with one -->
