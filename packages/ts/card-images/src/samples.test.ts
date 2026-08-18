// Renders the reference card in several appearances, checks the bytes, and
// leaves the pictures on disk for a person to look at.
//
// A rendering package whose tests only assert shapes is a rendering package
// nobody has seen the output of. These run on every `pnpm test`, so the samples
// are never stale, and `pnpm --filter @pendi/card-images samples` is the
// shortcut when looking is the point.
//
// Samples are NOT committed. They are derived from the card definitions and the
// token table, both of which are in git, and a binary that changes on every
// layout tweak is noise in a diff nobody can read anyway.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type AppearancePrefs,
  DEFAULT_APPEARANCE,
  resolveAppearancePrefs,
} from "@pendi/types";
import { describe, expect, it } from "vitest";
import {
  allowanceCard,
  type AllowanceCardSpec,
  balanceCard,
  type BalanceCardSpec,
  progressCard,
  type ProgressCardSpec,
  watchingCard,
  type WatchingCardSpec,
} from "./cards/index.js";
import { renderCard } from "./render.js";
import {
  ENGINE_NEED_ROWS,
  ENGINE_NEED_ROWS_UNLOGGED,
  WATCHING_FIXTURE,
  watchingSpec,
} from "./test-fixtures.js";

const here = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(here, "../samples");

const DAYS = [
  "2026-08-03",
  "2026-08-04",
  "2026-08-05",
  "2026-08-06",
  "2026-08-07",
  "2026-08-08",
  "2026-08-09",
];

const SPEC: ProgressCardSpec = {
  title: "Reading",
  unit: "pages",
  days: DAYS,
  // Thursday is missing on purpose: an unlogged day must draw as a track, not
  // as a zero.
  counts: {
    "2026-08-03": 22,
    "2026-08-04": 31,
    "2026-08-05": 18,
    "2026-08-07": 40,
    "2026-08-08": 26,
    "2026-08-09": 34,
  },
  goal: 25,
  // A note ADDS something. It must not re-spell the datum printed directly
  // above it — "6 of 7 days" followed by "six days out of seven" is a caption
  // for a number the reader has already read, and this fixture is what every
  // later card will copy the pattern from.
  note: "Your longest sittings land on the days you start before noon.",
};

/** PNG magic, then the IHDR width/height — enough to know resvg produced a real
 *  raster at the size we asked for, without a decoder. */
function pngSize(png: Buffer): { width: number; height: number } {
  expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

const appearance = (patch: Partial<AppearancePrefs>): AppearancePrefs =>
  resolveAppearancePrefs({ ...DEFAULT_APPEARANCE, ...patch });

const CASES: { name: string; appearance: AppearancePrefs }[] = [
  { name: "dawn-clementine", appearance: DEFAULT_APPEARANCE },
  {
    name: "dusk-sage",
    appearance: appearance({ theme: "dusk", accent: "sage" }),
  },
  {
    name: "umber-honey",
    appearance: appearance({ theme: "umber", accent: "honey" }),
  },
  {
    name: "contrast-slate",
    appearance: appearance({ theme: "contrast", accent: "slate" }),
  },
  {
    name: "sand-terracotta-neobrutalist",
    appearance: appearance({
      theme: "sand",
      accent: "terracotta",
      style: "neobrutalist",
    }),
  },
  {
    name: "light-sky-opendyslexic",
    appearance: appearance({
      theme: "light",
      accent: "sky",
      appFont: "opendyslexic",
    }),
  },
  {
    name: "system-following-dark",
    appearance: appearance({
      theme: "system",
      resolvedTheme: "dark",
      accent: "lavender",
    }),
  },
];

describe("the progress card", () => {
  mkdirSync(OUT, { recursive: true });

  it.each(CASES)("renders in $name", async ({ name, appearance: prefs }) => {
    const card = await renderCard(progressCard, SPEC, prefs);
    const size = pngSize(card.png);
    // The rasterised size must be the logical size × scale, whatever the card
    // computed — asserted against `size()` rather than a literal, so the two
    // cannot drift the way they did when the height was hard-coded.
    const logical = progressCard.size(SPEC);
    expect(size).toEqual({
      width: logical.width * 2,
      height: logical.height * 2,
    });
    expect(card.width).toBe(logical.width * 2);
    expect(card.svg).toContain("<svg");
    writeFileSync(resolve(OUT, `progress-${name}.png`), card.png);
    // The vector goes out beside the raster: it is what makes a layout question
    // answerable by reading rather than by squinting at pixels.
    writeFileSync(resolve(OUT, `progress-${name}.svg`), card.svg);
  });

  // Both the empty slot and the goal line are DASHED, and a dash is a claim
  // about pixels that only the vector can settle. satori drops the
  // `borderStyle` shorthand without complaining and draws a solid outline
  // instead — which the first version shipped, under a comment explaining why
  // dashed was the right choice. No colour assertion would ever have caught it.
  it("actually dashes what it says it dashes", async () => {
    const card = await renderCard(progressCard, SPEC, DEFAULT_APPEARANCE);
    const dashes = card.svg.match(/stroke-dasharray/g) ?? [];
    // One unlogged day in the fixture, plus the goal line.
    expect(dashes).toHaveLength(2);

    const noGoal = await renderCard(
      progressCard,
      { ...SPEC, goal: undefined },
      DEFAULT_APPEARANCE,
    );
    expect(noGoal.svg.match(/stroke-dasharray/g) ?? []).toHaveLength(1);
  });

  it("draws an empty window without inventing anything", async () => {
    const empty: ProgressCardSpec = {
      title: "Stretching",
      days: DAYS,
      counts: {},
      note: "Log whenever you like — there is no streak here to break.",
    };
    const card = await renderCard(progressCard, empty, DEFAULT_APPEARANCE);
    expect(pngSize(card.png).width).toBe(progressCard.size(empty).width * 2);
    // Not "0 of 7 days logged" — see DESIGN.md on empty states.
    expect(card.alt).toBe(
      "Stretching — nothing logged yet; all 7 days still open.",
    );
    expect(card.alt).not.toMatch(/\b0 of\b/);
    // The vector matters most on THIS sample: its entire content is the dashed
    // slots, which is the exact thing that shipped invisible once already.
    writeFileSync(resolve(OUT, "progress-empty.svg"), card.svg);
    writeFileSync(resolve(OUT, "progress-empty.png"), card.png);
  });

  it("says in words what the picture says", () => {
    expect(progressCard.alt(SPEC)).toBe(
      "Reading — 6 of 7 days logged, 28.5 pages on a typical day, goal 25 pages a day.",
    );
  });

  // The digest is a cache key, and `resolvedTheme` cannot reach the drawing for
  // anyone whose theme is not `system`. Three records, one picture, one key —
  // otherwise every OS light/dark flip evicts the card cache of every user with
  // an explicit theme.
  it("does not key on a field that cannot change the picture", async () => {
    const base = appearance({ theme: "dusk", accent: "sage" });
    const withLightMirror = appearance({
      theme: "dusk",
      accent: "sage",
      resolvedTheme: "light",
    });
    const withDarkMirror = appearance({
      theme: "dusk",
      accent: "sage",
      resolvedTheme: "dark",
    });
    const [a, b, c] = await Promise.all(
      [base, withLightMirror, withDarkMirror].map((p) =>
        renderCard(progressCard, SPEC, p),
      ),
    );
    expect(b.svg).toBe(a.svg);
    expect(c.svg).toBe(a.svg);
    expect(b.digest).toBe(a.digest);
    expect(c.digest).toBe(a.digest);
  });

  // …and the converse, so the fix above cannot have gone too far: a mirror that
  // DOES reach the drawing must still key apart.
  it("still keys on a mirror that `system` actually resolves through", async () => {
    const light = await renderCard(
      progressCard,
      SPEC,
      appearance({ theme: "system", resolvedTheme: "light" }),
    );
    const dark = await renderCard(
      progressCard,
      SPEC,
      appearance({ theme: "system", resolvedTheme: "dark" }),
    );
    expect(light.digest).not.toBe(dark.digest);
    // And `system`→light shares a key with an outright Light choice, because
    // they are the same picture.
    const explicit = await renderCard(
      progressCard,
      SPEC,
      appearance({ theme: "light" }),
    );
    expect(explicit.digest).toBe(light.digest);
  });

  // Two people looking at the same tracker in different themes must not collide
  // in a cache, and the same person twice must hit.
  it("digests the appearance as well as the data", async () => {
    const a = await renderCard(progressCard, SPEC, DEFAULT_APPEARANCE);
    const b = await renderCard(progressCard, SPEC, DEFAULT_APPEARANCE);
    const c = await renderCard(
      progressCard,
      SPEC,
      appearance({ accent: "lavender" }),
    );
    expect(a.digest).toBe(b.digest);
    expect(a.digest).not.toBe(c.digest);
  });

  // The scale is a rasterisation choice, not a layout one: the same card at 1x
  // and 2x must be the same drawing.
  it("scales without relaying out", async () => {
    const one = await renderCard(progressCard, SPEC, DEFAULT_APPEARANCE, {
      scale: 1,
    });
    const two = await renderCard(progressCard, SPEC, DEFAULT_APPEARANCE, {
      scale: 2,
    });
    expect(one.svg).toBe(two.svg);
    expect(pngSize(one.png).width).toBe(400);
    expect(pngSize(two.png).width).toBe(800);
  });
});

// ── The allowance card ──────────────────────────────────────────────────────
//
// Its states are not a gradient, so the sample set is one per STATE rather than
// one per palette: metered, spent, an account with no AI at all, one with no
// ceiling, and one where nothing is counted. Behaviour lives in
// `allowance-card.test.ts`; these exist to be looked at.

const ALLOWANCE_BUDGET = 10_000_000;

const metered = (used: number): AllowanceCardSpec => ({
  entitled: true,
  usage: {
    tokensUsed: used,
    tokenBudget: ALLOWANCE_BUDGET,
    periodDays: 30,
    exhausted: used >= ALLOWANCE_BUDGET,
  },
});

const ALLOWANCE_CASES: {
  name: string;
  spec: AllowanceCardSpec;
  appearance: AppearancePrefs;
}[] = [
  {
    name: "dawn-clementine",
    spec: metered(2_200_000),
    appearance: DEFAULT_APPEARANCE,
  },
  {
    name: "spent-dusk-sage",
    spec: metered(ALLOWANCE_BUDGET),
    appearance: appearance({ theme: "dusk", accent: "sage" }),
  },
  {
    name: "free-umber-honey",
    spec: {
      entitled: false,
      usage: { tokensUsed: 0, tokenBudget: 0, periodDays: 30, exhausted: true },
    },
    appearance: appearance({ theme: "umber", accent: "honey" }),
  },
  {
    name: "uncapped-contrast-slate",
    spec: {
      entitled: true,
      usage: {
        tokensUsed: 4_000_000,
        tokenBudget: null,
        periodDays: 30,
        exhausted: false,
      },
    },
    appearance: appearance({ theme: "contrast", accent: "slate" }),
  },
  {
    name: "unmetered-light-sky-opendyslexic",
    spec: { entitled: true },
    appearance: appearance({
      theme: "light",
      accent: "sky",
      appFont: "opendyslexic",
    }),
  },
  {
    name: "sand-terracotta-neobrutalist",
    spec: metered(6_500_000),
    appearance: appearance({
      theme: "sand",
      accent: "terracotta",
      style: "neobrutalist",
    }),
  },
];

describe("the allowance card", () => {
  mkdirSync(OUT, { recursive: true });

  it.each(ALLOWANCE_CASES)("renders in $name", async ({
    name,
    spec,
    appearance: prefs,
  }) => {
    const card = await renderCard(allowanceCard, spec, prefs);
    const logical = allowanceCard.size(spec);
    expect(pngSize(card.png)).toEqual({
      width: logical.width * 2,
      height: logical.height * 2,
    });
    expect(card.svg).toContain("<svg");
    writeFileSync(resolve(OUT, `allowance-${name}.png`), card.png);
    writeFileSync(resolve(OUT, `allowance-${name}.svg`), card.svg);
  });
});

// ── The balance card ────────────────────────────────────────────────────────
//
// The rows are real `cycleDonutModel(...).needRows` output — see
// `test-fixtures.ts`, which records the three ways an invented fixture got them
// wrong. Obligations is over its ceiling on purpose: that is the state most at
// risk of being drawn as a failure, and it must not be.

const BALANCE_SPEC: BalanceCardSpec = {
  tense: "today",
  rows: ENGINE_NEED_ROWS,
  note: "A heavy one — the ceiling is a note, not a verdict.",
};

const BALANCE_CASES: {
  name: string;
  spec: BalanceCardSpec;
  appearance: AppearancePrefs;
}[] = [
  {
    name: "dawn-clementine",
    spec: BALANCE_SPEC,
    appearance: DEFAULT_APPEARANCE,
  },
  {
    name: "dusk-sage",
    spec: BALANCE_SPEC,
    appearance: appearance({ theme: "dusk", accent: "sage" }),
  },
  {
    // The theme where four of the six kind hues need correcting.
    name: "sand-terracotta-neobrutalist",
    spec: BALANCE_SPEC,
    appearance: appearance({
      theme: "sand",
      accent: "terracotta",
      style: "neobrutalist",
    }),
  },
  {
    name: "light-sky-opendyslexic",
    spec: BALANCE_SPEC,
    appearance: appearance({
      theme: "light",
      accent: "sky",
      appFont: "opendyslexic",
    }),
  },
  {
    // A cycle already lived, and one still ahead — the tense is the only thing
    // that changes, and it changes words rather than geometry.
    name: "past-umber-honey",
    spec: { tense: "past", rows: ENGINE_NEED_ROWS },
    appearance: appearance({ theme: "umber", accent: "honey" }),
  },
  {
    // Nothing measured and nothing logged — the `·` form, and every `src` null,
    // so a reviewer can see the provenance chips genuinely disappear.
    name: "unlogged-dawn-clementine",
    spec: { tense: "today", rows: ENGINE_NEED_ROWS_UNLOGGED },
    appearance: DEFAULT_APPEARANCE,
  },
  {
    name: "empty-dawn-clementine",
    spec: { tense: "today", rows: [] },
    appearance: DEFAULT_APPEARANCE,
  },
];

describe("the balance card", () => {
  mkdirSync(OUT, { recursive: true });

  it.each(BALANCE_CASES)("renders in $name", async ({
    name,
    spec,
    appearance: prefs,
  }) => {
    const card = await renderCard(balanceCard, spec, prefs);
    const logical = balanceCard.size(spec);
    expect(pngSize(card.png)).toEqual({
      width: logical.width * 2,
      height: logical.height * 2,
    });
    expect(card.svg).toContain("<svg");
    writeFileSync(resolve(OUT, `balance-${name}.png`), card.png);
    writeFileSync(resolve(OUT, `balance-${name}.svg`), card.svg);
  });
});

// ── The watching card ───────────────────────────────────────────────────────
//
// The fixture's JOIN order (Alex, Sam, Jo, Robin) crosses its POSITION order
// (Sam, Robin, Alex, Jo), so the drawn bars are 127px, 296px, 0px, 296px — not
// a descending staircase. `test-fixtures.ts` records why that matters: the
// earlier fixture had the two orders coincide, so every sample rendered the
// podium WATCHING-TOGETHER.md forbids while the comments claimed otherwise.

const WATCHING_SPEC = WATCHING_FIXTURE;

/** A watcher binds nothing, so they have no point of their own and every place
 *  is past it. The picture is honest rather than empty. */
const WATCHING_WATCHER: WatchingCardSpec = watchingSpec(
  {
    title: "Dungeon Meshi",
    unit: "episodes",
    people: WATCHING_SPEC.people.filter((p) => !p.you),
    note: "Nothing spoiled — open it when you want the numbers.",
  },
  // A watcher appears in no drawn row, so their viewer id is stated rather than
  // found — there is no `you` to read it off.
  "user:robin",
);

const WATCHING_SOLO: WatchingCardSpec = watchingSpec({
  title: "Piranesi",
  unit: "chapters",
  people: [
    {
      id: "user:robin",
      name: "Robin",
      joinedAt: "2026-07-02T10:00:00.000Z",
      point: { kind: "open", furthest: 4 },
      you: true,
    },
  ],
});

const WATCHING_CASES: {
  name: string;
  spec: WatchingCardSpec;
  appearance: AppearancePrefs;
}[] = [
  {
    name: "dawn-clementine",
    spec: WATCHING_SPEC,
    appearance: DEFAULT_APPEARANCE,
  },
  {
    name: "dusk-sage",
    spec: WATCHING_SPEC,
    appearance: appearance({ theme: "dusk", accent: "sage" }),
  },
  {
    name: "sand-terracotta-neobrutalist",
    spec: WATCHING_SPEC,
    appearance: appearance({
      theme: "sand",
      accent: "terracotta",
      style: "neobrutalist",
    }),
  },
  {
    // The widest face this package ships, and the case that guards the row's
    // longest reading: "Past your spot (last watched Aug 3, 2025)" — 40
    // characters, against the 14 of "Past your spot" alone.
    //
    // A narrow readout COLUMN is what overflowed once; the two-line row replaced
    // it, so the reading now shares a full-width line with the name and the name
    // truncates first. The prior-year date is deliberate: it is the longest form
    // `lastWatchedLabel` can emit, so this sample sizes against the worst case
    // rather than a short weekday that would flatter it.
    name: "light-sky-opendyslexic",
    spec: WATCHING_SPEC,
    appearance: appearance({
      theme: "light",
      accent: "sky",
      appFont: "opendyslexic",
    }),
  },
  {
    // `CoverReason: 'unplaced'` — a watcher has no spot, so every covered row
    // reads "Not shown yet" and never "Past your spot" — the card states the
    // fact where the app offers a button, because a picture has no tap.
    name: "watcher-dawn-clementine",
    spec: WATCHING_WATCHER,
    appearance: DEFAULT_APPEARANCE,
  },
  {
    // `CoverReason: 'past'` — the OTHER cover label, which no other sample
    // draws: it needs a covered place with no last-watched day AND a viewer who
    // has a spot of their own. Without this the phrase shipped unseen.
    name: "covered-no-day-dawn-clementine",
    spec: {
      ...WATCHING_SPEC,
      people: WATCHING_SPEC.people.map((p) =>
        p.point.kind === "covered" ? { ...p, point: { kind: "covered" } } : p,
      ),
    },
    appearance: DEFAULT_APPEARANCE,
  },
  {
    name: "solo-dawn-clementine",
    spec: WATCHING_SOLO,
    appearance: DEFAULT_APPEARANCE,
  },
];

describe("the watching card", () => {
  mkdirSync(OUT, { recursive: true });

  it.each(WATCHING_CASES)("renders in $name", async ({
    name,
    spec,
    appearance: prefs,
  }) => {
    const card = await renderCard(watchingCard, spec, prefs);
    const logical = watchingCard.size(spec);
    expect(pngSize(card.png)).toEqual({
      width: logical.width * 2,
      height: logical.height * 2,
    });
    expect(card.svg).toContain("<svg");
    writeFileSync(resolve(OUT, `watching-${name}.png`), card.png);
    writeFileSync(resolve(OUT, `watching-${name}.svg`), card.svg);
  });
});
