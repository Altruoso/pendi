// Fixtures shared by every test and sample in this package.
//
// **They live in one file because they were wrong in three.** The balance rows
// were duplicated across `samples.test.ts`, `balance-card.test.ts` and
// `card-legibility.test.ts`, each claiming to be engine output "down to the
// `amount` strings", and none of them was — and the watching fixture's comments
// described an ordering the data did not have. Copies drift; one copy cannot.
//
// This is a TEST support module, not part of the package's public surface: it is
// imported by tests only and is not re-exported from `index.ts`.

import type { CycleNeedRow } from "@pendi/types";
import type { WatchingCardPerson, WatchingCardSpec } from "./cards/index.js";

// ── The balance card's rows ─────────────────────────────────────────────────

/**
 * Real `cycleDonutModel(...).needRows` output — every field the engine sets and
 * nothing it does not, in the engine's own emission order.
 *
 * The scenario is chosen so each branch is exercised: age 32; quotas set to
 * sleep 480 / you-time 210 / social 60 / obligated max 480; measured sleep 450;
 * logged actuals of 90 min you-time and 120 min social; obligations at 540
 * against a 480 ceiling. That gives `sleep: "under"`, `youTime: "under"`,
 * `social: "ok"` and `obligated: "over"`.
 *
 * **Three things an invented fixture got wrong, all load-bearing:**
 *
 *  - **`hoursish` never emits minutes.** It snaps to the nearest half hour and
 *    returns `Nh` or `N½h`, so "7h 20m" cannot occur. Sleep's template is prose
 *    with no middle dot at all (`slept 7½h of 8h`); only You time, Social and
 *    Obligations carry `·`.
 *  - **The engine emits exactly two `src` values, `"measured"` and `"logged"`,
 *    plus `null`.** They are VALUE provenance — where the number on the bar came
 *    from. `"yours"`/`"suggested"` are target provenance and are prose in
 *    `balance-section.svelte`, never a `CycleNeedRow` field; the earlier fixture
 *    mixed the two axes into one column, so adjacent rows meant different things.
 *  - **`note` is always a present key** on all four rows, `null` when quiet.
 *    Obligations carries no `src`, no `floor` and no `target` at all.
 *
 * Fidelity is not pedantry here: this fixture is the only input to the glyph
 * sweep, so what it contains decides which characters get checked.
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

/** The same cycle with no device sync and nothing logged: the word "actually"
 *  disappears, the `·` form takes over, and every `src` goes null. */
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
    value: 150,
    floor: 120,
    ceil: 300,
    target: 210,
    amount: "2½h · target 3½h",
    note: null,
    src: null,
  },
];

// ── The watching card's people ──────────────────────────────────────────────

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
    point: { kind: "covered", lastWatched: "Tue" },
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

export const WATCHING_FIXTURE: WatchingCardSpec = {
  title: "Dungeon Meshi",
  unit: "episodes",
  people: WATCHING_PEOPLE,
  note: "You are all somewhere in the same story, which is the whole point.",
};
