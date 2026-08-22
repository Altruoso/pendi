# Track E — relocations for the merge agent to fold into `docs/`

Track E owns `packages/ts/{engine,data,types}`. `docs/` is shared, so nothing
below has been written into a real doc. Each entry names its target doc and
section.

Most of Track E's cuts needed no relocation: the arguments were **already** in
the doc of record, and the code was carrying a second copy. Where that was true
the code now carries a `docs/X.md §"heading"` pointer instead, and there is no
entry here. The entries below are the cases where the argument was genuinely
homeless.

---

### `docs/ARCHITECTURE.md` § new subsection under "Database: SurrealDB v3"

Source: `packages/ts/data/src/repositories/integration-link.repository.ts:327-334`
(at `307e99e0`), removed as a second copy.

**Verdict: probably fold nothing. Recorded here so the decision is deliberate
rather than accidental.** The track brief flagged the index-name tie-break fact
as load-bearing and asked that it move to `docs/ARCHITECTURE.md` or beside the
schema rather than be deleted. On inspection **it is already beside the schema**,
in full, in `packages/ts/data/src/schema.ts:134-152` — inside the SQL comments of
the `DEFINE`-statement template literal, which Track E did not touch:

> …OTHERWISE EQUIVALENT for a predicate, SurrealDB breaks the tie by NAME ORDER
> and takes the later name — so a composite sorting before the single-column
> `<table>_user` was silently never chosen and every read fell back to scanning
> the user's whole table. Name order is only the TIE-BREAK, not the whole rule…

What was deleted from `integration-link.repository.ts` was a restatement of that
note, wrapped in an explanation of the CALLERS' loop shapes (the plan-block sweep
iterating per row, the release sweep per recipient) — caller behaviour that is
not that file's to tell.

If a reviewer wants the fact discoverable from `docs/` as well as from the schema
source, this is the paragraph to add under "Database: SurrealDB v3":

> **Index selection on the pinned engine.** Where two indexes are otherwise
> equivalent for a predicate, SurrealDB's planner breaks the tie by INDEX NAME
> and takes the one sorting LAST. A composite named so that it sorts BEFORE the
> single-column `<table>_user` is therefore silently never chosen, and every read
> falls back to a full scan of the user's rows. This is why the composites in
> `schema.ts` are named `<table>_user_<col>`. Two related rules live with it: the
> planner will not use a composite whose second column is a nested path (so
> denormalise a top-level scalar beside the object, as `project_step` does with
> `projectId`), and `DEFINE … IF NOT EXISTS` never drops an old name, so a
> renamed index leaves dead weight maintained on every write until it is
> explicitly `REMOVE`d.

---

### `docs/SCHEDULING.md` § "Resolving a day" — an addition, not a replacement

Source: `packages/ts/engine/src/schedule.ts` (several per-function blocks).

`docs/SCHEDULING.md` is 147 lines against `schedule.ts`'s 765 comment lines at
`307e99e0`, so it does NOT yet own everything the file was arguing. Track E only
deleted argument it could confirm was duplicated or was pure history, and
compressed the rest in place rather than moving it. Two facts are worth promoting
into the doc so the code can eventually point instead of state:

> **Imported calendar anchors are in-memory and never persisted.** A persisted
> `DayOverride` is part of the user's own plan and therefore flows into the
> outbound `.ics` feed, which would echo every imported event straight back out
> of Pendi. Keeping them in memory means the feed physically cannot see them; the
> `extcal-` uid prefix is only the second line of defence. `profile.commitments`
> is the other wrong home — the profile controller rebuilds the base schedule on
> every save, and a `Commitment` is a weekly days+start+end shape that cannot
> express "this one Tuesday at 14:00".

> **One meeting is one anchor, whatever it arrived on.** Occurrences sharing a
> foreign `UID` (globally unique per RFC 5545 §3.8.4.7) merge into a single
> override whose `origin.sources` names every calendar that delivered it. The
> uid is keyed on the FOREIGN uid alone and deliberately not on the source:
> keying on `(sourceId, uid)` stacks one standup into two blocks for anybody with
> both a work and a personal calendar connected. It is hashed rather than
> character-stripped because a stripping regex is not injective, so two foreign
> uids differing only in stripped characters would collapse into one and the
> de-dupe would silently drop the second. All-day events are skipped entirely:
> they carry no time commitment, and a 24-hour fixed block would erase the day.

---

### `docs/PROJECTS.md` § "Capacity fill: which minutes land on which days"

Source: `packages/ts/engine/src/projects.ts` (the `ctxFromCapacity` and
`capacityFill` blocks).

The doc already argues the fill. One operational invariant it does not state, and
which cost real debugging, is worth a sentence:

> **`workingDays` is never derived from free time.** The tempting derivation —
> "the weekdays that have room" — is wrong for exactly the projects that need
> pairing most: a `during`-paired project works best on the days with no free
> time at all, because it spends the commitment's minutes rather than the day's.
> Two states make the fill's walk non-terminating and are guarded explicitly: an
> EMPTY working set (reachable only through pairing, by intersecting a project's
> own days with its commitment's) means no date is ever a working day, so the
> date marches until it leaves the representable range and throws; and a
> non-positive budget (a commitment declaring `headspaceMin: 0`) allocates
> nothing on every working day, so the remaining total never decreases. Either
> way nothing schedules, `projectedFinish` stays honestly undefined, and the
> caller surfaces why.

---

## Not relocated, and why

- **Academic citations attached to constants** (`catalog.ts`, `schedule.ts`,
  `robust-stats.ts`) were KEPT inline, compressed to one clause. They are the
  shortest possible form of "do not change this number", which is the rule's own
  "a reason a plausible alternative is silently wrong". The derivations around
  them went; `docs/research/EXTRACTED_PARAMETERS.md` already holds those.
- **`docs/WATCHING-TOGETHER.md`** needed nothing: every argument cut from
  `types/src/media-comparisons.ts` was already there, mostly verbatim
  (§"The identity of a title", §"Position, not pace", §"Nobody is ahead or
  behind", §"Two members may honestly disagree about `total`",
  §"`lastWatchedDay` is a day, and it is not a lapse", §"Finding each other").
  The types now cite those headings.
- **`docs/COMPARISONS.md`** likewise for `types/src/robust-stats.ts`
  (§"The statistics", §"GOAL_HEADROOM_SCALE", §"How the tie margins were
  calibrated").
