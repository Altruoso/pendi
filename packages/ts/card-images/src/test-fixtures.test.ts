// The fixtures are held to the grammar their producers can actually emit.
//
// **Four separate findings on this track were fixture fidelity**, every one of
// them the same mistake in a different field: a fixture encoded a BELIEF about
// what some other package writes, and the belief was wrong. Invented `src`
// values, an `amount` carrying minutes that `hoursish` cannot produce, two
// vulgar fractions nothing emits, and a last-watched label that was a weekday
// where the app writes a date.
//
// The obvious fix — call the producers and derive the fixtures — was tried and
// reverted: `cycleDonutModel` needs `@pendi/engine` as a devDependency here, and
// adding it renormalised the whole lockfile (6,132 insertions, 10,930 deletions)
// which is both outside this package's territory and a merge hazard;
// `lastWatchedLabel` lives in a Svelte package this one must never depend on.
//
// So the defence is grammar instead of derivation. It is weaker — it cannot know
// that Sleep's band is 420–540 — but it is exactly as strong where the failures
// actually happened, it costs no dependency, and it would have caught three of
// the four findings on its own. What it cannot check is listed at the bottom.

import { describe, expect, it } from "vitest";
import {
  ENGINE_NEED_ROWS,
  ENGINE_NEED_ROWS_UNLOGGED,
  LAST_WATCHED_LABEL,
} from "./test-fixtures.js";

const ALL_ROWS = [...ENGINE_NEED_ROWS, ...ENGINE_NEED_ROWS_UNLOGGED];

describe("the balance fixture speaks the engine's grammar", () => {
  /**
   * `hoursish` is the only thing that turns minutes into words for these rows,
   * and it snaps to the half hour:
   *
   *     const h = Math.round(min / 30) / 2;
   *     return h === Math.floor(h) ? `${h}h` : `${Math.floor(h)}½h`;
   *
   * So every duration it can produce is `Nh` or `N½h`. It has no minutes branch
   * at all, which is why "7h 20m · target 8h" was not a slightly-off fixture but
   * an impossible one.
   */
  it("never writes a duration in minutes", () => {
    for (const row of ALL_ROWS) {
      expect(row.amount, row.label).not.toMatch(/\d+\s*m\b/);
    }
  });

  it("writes every duration as whole or half hours", () => {
    for (const row of ALL_ROWS) {
      const durations = row.amount.match(/\d+½?h/g) ?? [];
      expect(durations.length, `${row.label}: "${row.amount}"`).toBeGreaterThan(
        0,
      );
      for (const d of durations) expect(d).toMatch(/^\d+½?h$/);
    }
  });

  /**
   * `src` is VALUE provenance and `cycleDonutModel` sets only these.
   *
   * `"yours"` and `"suggested"` are real `CycleNeedRow` values — `plans.ts`
   * documents all four — but they are TARGET provenance, attached by the Balance
   * section rather than by this model. A fixture carrying them puts two
   * different meanings in one column on adjacent rows.
   */
  it("carries only the provenance this model emits", () => {
    for (const row of ALL_ROWS) {
      expect(
        row.src === undefined || row.src === null ? null : (row.src as string),
        row.label,
      ).toSatisfy(
        (v: string | null) => v === null || v === "measured" || v === "logged",
      );
    }
  });

  /** The engine always sets the key, `null` when it has nothing to say — so an
   *  absent `note` is a fixture that skipped a field rather than a quiet row. */
  it("states a note on every row, even when it is empty", () => {
    for (const row of ENGINE_NEED_ROWS) {
      expect(Object.hasOwn(row, "note"), row.label).toBe(true);
    }
  });

  /** Every colour is a `--kind-*` token; the model maps budgets to that family
   *  and nothing else, and the balance card's legibility allow-list assumes it. */
  it("colours every row from the kind family", () => {
    for (const row of ALL_ROWS) {
      expect(row.color, row.label).toMatch(/^var\(--kind-[a-z]+\)$/);
    }
  });

  /** Both readings and both notes stay inside the characters this package has
   *  seen render — the fixture is the glyph sweep's only input, so a character
   *  smuggled in here silently widens what that sweep believes is safe. */
  it("uses only characters the shipped fonts carry", () => {
    const allowed = new Set([..."·—½"]);
    for (const row of ALL_ROWS) {
      const text = `${row.label}${row.amount}${row.note ?? ""}`;
      const bad = [...text].filter(
        (ch) => (ch.codePointAt(0) ?? 0) > 0x7f && !allowed.has(ch),
      );
      expect([...new Set(bad)], row.label).toEqual([]);
    }
  });
});

describe("the last-watched label speaks the app's grammar", () => {
  /**
   * `lastWatchedLabel` formats with a hardcoded `'en'` `DateFormatter`:
   * `{ month: 'short', day: 'numeric' }` inside the current year, plus
   * `year: 'numeric'` outside it. So the only two shapes are `"Aug 8"` and
   * `"Aug 3, 2025"` — never a weekday, and never anything relative, because the
   * rule forbids counting the days since.
   */
  it("is an absolute short-month date", () => {
    expect(LAST_WATCHED_LABEL).toMatch(/^[A-Z][a-z]{2,3} \d{1,2}(, \d{4})?$/);
  });

  it("is never a weekday, and never relative", () => {
    expect(LAST_WATCHED_LABEL).not.toMatch(/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)/i);
    expect(LAST_WATCHED_LABEL).not.toMatch(/ago|yesterday|today|last|since/i);
  });

  /**
   * The prior-year form is deliberate: it is the LONGEST shape the formatter can
   * emit, so the OpenDyslexic sample sizes the row against the worst case rather
   * than a short current-year label that would flatter it. It is also stable —
   * a current-year label changes shape the moment the year rolls over.
   */
  it("is the long form, so the width case guards the worst case", () => {
    expect(LAST_WATCHED_LABEL).toMatch(/, \d{4}$/);
  });
});

// What this file CANNOT check, stated so nobody reads it as total: that Sleep's
// band really is 420–540, that "squeezed — guard a gap if you can" is really the
// under-you-time note, or that the rows arrive in this order. Those are values,
// not grammar, and they remain trusted against a traced read of
// `packages/ts/engine/src/cycle-donut.ts`. Deriving them is the only thing that
// would settle them, and the cost of that is recorded in `test-fixtures.ts`.
