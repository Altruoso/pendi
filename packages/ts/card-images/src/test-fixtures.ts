// Fixtures shared by every test and sample in this package.
//
// **They live in one file because they were wrong in three**, and every value
// here is now TRANSCRIBED FROM A VERIFIED TRACE of the real producer rather than
// guessed. Four separate findings landed on fixture fidelity alone: invented
// `src` values, an `amount` carrying minutes that `hoursish` cannot produce, two
// vulgar fractions nothing emits, and a last-watched label the app never writes.
//
// **Deriving them by calling the producers was tried and reverted, and the
// reason is worth recording.** Importing `cycleDonutModel` needs
// `@pendi/engine` as a devDependency of this package; adding it made pnpm
// renormalise the entire lockfile — 6,132 insertions and 10,930 deletions,
// quote style rewritten throughout — which is a change outside this package's
// territory and the kind of diff that destroys a merge. `lastWatchedLabel` is
// worse: it lives in a Svelte package this one must never depend on.
//
// So the fixtures stay authored, and the defence moved instead to
// `test-fixtures.test.ts`, which asserts the GRAMMAR each producer can actually
// emit. That is dependency-free and would have caught three of the four findings
// above on its own.
//
// **What each fixture is trusted to have got right**, since trust is now the
// mechanism:
//
//   - `ENGINE_NEED_ROWS` — the labels, the `--kind-*` colours, the band numbers
//     and the `note` strings, traced through `cycle-donut.ts` for the inputs
//     named below. The `amount` grammar and the `src` domain are no longer
//     trusted; they are asserted.
//   - `LAST_WATCHED_LABEL` — that `lastWatchedLabel` formats a prior-year day as
//     `"Aug 3, 2025"`. Its SHAPE is asserted; the month abbreviation and comma
//     placement are trusted.
//
// This is a TEST support module, not part of the package's public surface: it is
// imported by tests only and is not re-exported from `index.ts`.

import type { CycleNeedRow } from "@pendi/types";
import type { WatchingCardPerson, WatchingCardSpec } from "./cards/index.js";

// ── The balance card's rows, derived from the engine that makes them ────────

/**
 * `cycleDonutModel(...).needRows` for one traced cycle.
 *
 * The inputs it corresponds to, so anybody can re-derive it: age 32; quotas
 * sleep 480 / you-time 210 / social 60 / obligated-max 480; a `DayBalance` whose
 * `sleepMin` is **435**, obligated 540, personal 180, free 120, connection 60; a
 * `QuotaReport` whose sleep and you-time states are `"under"` and whose
 * obligated is `"over"` with `loaded: true`; measured sleep 450; logged actuals
 * of 90 you-time and 120 social.
 *
 * **435, not 480, and the difference is the whole point of writing the inputs
 * down.** `quotaReportFor` derives the sleep state from `balance.sleepMin`
 * against the target less its 30-minute slack, so 480 forces `"ok"`, which
 * forces `note` to `null` and contradicts the row below. The measured 450 is
 * what reaches `value` and `amount` (`sleep = measuredSleepMin ?? plannedSleep`),
 * so the planned figure never shows — which is exactly why an inconsistent one
 * sat here unnoticed.
 *
 * Measured sleep and logged actuals are both present, so this is the branch
 * where "reality over allotment" has fired: the readings say "slept" and
 * "actually", and `src` carries `"measured"` / `"logged"`. The states are
 * `under`/`over` rather than `ok` on purpose — `ok` leaves every `note` null,
 * which would exercise only the quiet path and never the line this card most
 * needs to not draw as a failure.
 *
 * **`src` here is VALUE provenance, and this model emits only `"measured"`,
 * `"logged"` or `null`.** `"yours"` and `"suggested"` are legitimate
 * `CycleNeedRow` values — `plans.ts` documents all four on the field and
 * `needs-bars.svelte` renders them — but **nothing in the app sets them**:
 * `balance-section.svelte` writes those words as prose on the target line, and
 * only the two `.stories.svelte` files pass them as `src`. They describe TARGET
 * provenance, so a fixture carrying them is not engine-shaped, and the one that
 * did made adjacent rows mean different things in a single column.
 */
export const ENGINE_NEED_ROWS: CycleNeedRow[] = [
  {
    label: "Sleep",
    color: "var(--kind-rest)",
    value: 450,
    floor: 420,
    ceil: 540,
    target: 480,
    amount: "slept 7½h of 8h",
    note: "runs short of the target",
    src: "measured",
  },
  {
    label: "You time",
    color: "var(--kind-personal)",
    value: 90,
    floor: 120,
    ceil: 300,
    target: 210,
    amount: "1½h actually · target 3½h",
    note: "squeezed — guard a gap if you can",
    src: "logged",
  },
  {
    label: "Social",
    color: "var(--kind-connection)",
    value: 120,
    floor: 30,
    ceil: 240,
    target: 60,
    amount: "2h actually · target 1h",
    note: null,
    src: "logged",
  },
  {
    label: "Obligations",
    color: "var(--kind-work)",
    value: 540,
    ceil: 480,
    ceilingMode: true,
    amount: "9h · ceiling 8h",
    note: "past the ceiling — an honest day, not a failing one",
  },
];

/**
 * The same cycle with no device sync and nothing logged — the branch where
 * "actually" disappears, the planned wording takes over, and `src` goes null.
 *
 * **The values and the notes have to agree, and twice they did not.** With
 * nothing measured or logged, `value` IS the number the state derives from — so
 * each row's amount and its note are two statements about one figure, and a
 * value satisfying only one of them describes a cycle no input can produce.
 *
 * **The two thresholds are different, which is what made this hard to see.**
 * Both notes read `quota.<need>.state === "under"`, but that state is produced
 * in `pursuits.ts` by two unrelated rules:
 *
 *  - **Sleep** — `balance.sleepMin < sleepTarget - sleepWarnSlackMin`, i.e.
 *    below **450** for an 8h target. `hoursish` pins `"7½h planned"` to 435–464,
 *    so **435** satisfies both.
 *  - **You time** — `youTimePlanned < youFloor`, where
 *    `youFloor = Math.min(youTimeFloorMin, youTimeTarget)` = **120**. It is NOT
 *    the 210 target, and `Math.min` caps it at 120 for every profile. So
 *    **90** — `"1½h"` — is under; 150 was inside the band, which made the row
 *    contradict its own `floor: 120` while claiming to be squeezed.
 *
 * **The lesson, narrower than "read the producer".** A field derived through a
 * SELECTOR needs the selector's INPUT traced, not the selector. `cycle-donut.ts`
 * shows only `note: state === "under" ? … : null`; reading it settles the
 * wording and tells you nothing about which numbers reach it. Whoever writes a
 * fixture field has to follow the value one hop further back than the file that
 * prints it.
 */
export const ENGINE_NEED_ROWS_UNLOGGED: CycleNeedRow[] = [
  {
    label: "Sleep",
    color: "var(--kind-rest)",
    value: 435,
    floor: 420,
    ceil: 540,
    target: 480,
    amount: "7½h planned of 8h",
    note: "runs short of the target",
    src: null,
  },
  {
    label: "You time",
    color: "var(--kind-personal)",
    value: 90,
    floor: 120,
    ceil: 300,
    target: 210,
    amount: "1½h · target 3½h",
    note: "squeezed — guard a gap if you can",
    src: null,
  },
];

// ── The watching card's people ──────────────────────────────────────────────

/**
 * The last-watched day as the app actually labels it.
 *
 * `lastWatchedLabel` (app-core's `media-comparison-view.ts`) formats
 * `lastWatchedDay` with a hardcoded `'en'` `DateFormatter`, giving `"Aug 8"`
 * inside the current year and `"Aug 3, 2025"` outside it — absolute always,
 * because the rule forbids counting the days since and "3 weeks ago" is that
 * count wearing a friendlier face.
 *
 * **The prior-year form is used here on purpose, twice over.** It is the LONGEST
 * thing this card's reading can hold, which is what the OpenDyslexic sample is
 * there to size against; and it is stable, where a current-year label would
 * silently change shape the moment the year rolled over and take a sample with
 * it. Transcribed rather than called, because that formatter lives in a Svelte
 * package this one must not depend on — so this string, alone among the
 * fixtures, is trusted rather than derived.
 */
export const LAST_WATCHED_LABEL = "Aug 3, 2025";

/**
 * Four participants whose JOIN ORDER genuinely crosses their POSITION ORDER.
 *
 * This is the whole point of the fixture and an earlier one got it exactly
 * backwards. There, join order and descending position order were the SAME
 * sequence, so every sample rendered a clean descending staircase with the
 * person who had marked nothing at the bottom — the podium
 * `WATCHING-TOGETHER.md` forbids — while three comments claimed the two orders
 * disagreed. The sort was right; the demonstration proved nothing.
 *
 * Here, by join time: Alex (6), Sam (covered, therefore past 14), Jo (nothing),
 * Robin (14, the viewer). By descending position: Sam, Robin, Alex, Jo. No
 * prefix of one is a prefix of the other, and the drawn bars land at roughly
 * 127px, 296px, 0px, 296px — visibly not a staircase.
 */
export const WATCHING_PEOPLE: WatchingCardPerson[] = [
  {
    name: "Alex",
    joinedAt: "2026-07-01T10:00:00.000Z",
    point: { kind: "open", furthest: 6 },
  },
  {
    name: "Sam",
    joinedAt: "2026-07-02T10:00:00.000Z",
    point: { kind: "covered", lastWatched: LAST_WATCHED_LABEL },
  },
  {
    name: "Jo",
    joinedAt: "2026-07-03T10:00:00.000Z",
    point: { kind: "unmarked" },
  },
  {
    name: "Robin",
    joinedAt: "2026-07-04T10:00:00.000Z",
    point: { kind: "open", furthest: 14 },
    you: true,
  },
];

/**
 * The same four, sorted DESCENDING BY POSITION — the leaderboard a careless
 * caller would build, and what the card must refuse to reproduce.
 *
 * Covered sorts highest because a covered point is past the viewer's by
 * definition; then the viewer at 14, then Alex at 6, then Jo with nothing.
 */
export const WATCHING_BY_POSITION: WatchingCardPerson[] = [
  WATCHING_PEOPLE[1],
  WATCHING_PEOPLE[3],
  WATCHING_PEOPLE[0],
  WATCHING_PEOPLE[2],
];

/** The comparison every watching fixture in this file is a picture of. */
export const WATCHING_COMPARISON_ID = "media_comparison:dungeon-meshi";

/**
 * The id a fixture person is given — their display name, lowercased.
 *
 * A convenience for tests, and NOT a claim about the real producer: a real
 * `userId` is an opaque record id with no relation to a display name, and two
 * people may legitimately share a name. It is used here only because every
 * fixture person's name is distinct, which keeps the derived ids distinct too.
 */
export const watchingMemberId = (person: WatchingCardPerson): string =>
  `user:${person.name.toLowerCase().replace(/\s+/g, "-")}`;

/** Everything a `watching` spec draws — the identity fields are the rest. */
export type WatchingDrawn = Omit<
  WatchingCardSpec,
  "comparisonId" | "viewerId" | "memberIds"
>;

/**
 * A complete `watching` spec from the part of it that gets drawn, with the
 * three identity fields DERIVED from the people it names.
 *
 * **Derived rather than written out, because the three are not free-standing
 * values — they are statements ABOUT `people`, and a fixture that states them
 * by hand drifts from the array beside it silently.** `memberIds` is supposed
 * to be everyone the picture names and `viewerId` the `you` row; a hand-written
 * triple copied across eight call sites would be right at the first and stale
 * at the rest, which is exactly the fixture-fidelity failure this file's own
 * header opens by recording.
 *
 * `viewer` is for the watcher case: somebody bound to the comparison who is
 * drawn in nobody's row, so there is no `you` to read an id off. Without a
 * `you` row and without it, this throws rather than emitting an empty
 * `viewerId` — a spec that cannot say whose view it is would be refused at mint
 * anyway, and a fixture that silently produced one would be a test asserting
 * against a card no route would ever serve.
 */
export function watchingSpec(
  drawn: WatchingDrawn,
  viewer?: string,
): WatchingCardSpec {
  const you = drawn.people.find((p) => p.you);
  const viewerId = viewer ?? (you ? watchingMemberId(you) : undefined);
  if (!viewerId) {
    throw new Error(
      "watchingSpec: no `you` row and no explicit viewer — a watching spec must say whose view it is.",
    );
  }
  const memberIds = drawn.people.map(watchingMemberId);
  // A watcher is a member of the comparison who appears in no drawn row, so
  // their own id would otherwise be missing from the set the mint route checks.
  if (!memberIds.includes(viewerId)) memberIds.push(viewerId);
  return {
    comparisonId: WATCHING_COMPARISON_ID,
    viewerId,
    memberIds,
    ...drawn,
  };
}

export const WATCHING_FIXTURE: WatchingCardSpec = watchingSpec({
  title: "Dungeon Meshi",
  unit: "episodes",
  people: WATCHING_PEOPLE,
  note: "You are all somewhere in the same story, which is the whole point.",
});
