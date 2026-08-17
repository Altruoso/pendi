// `/balance` — the hours, and the one thing this command must not re-decide.
//
// The property that matters most here is a NEGATIVE one: the bars are the
// engine's and this command passes them through untouched. It is worth a test
// rather than a comment because the failure it prevents is invisible — a
// suppressed row drawn back looks like a feature, not a bug, to everybody except
// the person who chose the silence.

import { describe, expect, it, vi } from "vitest";
import { cycleDonutModel } from "@pendi/engine";
import type { BalanceDay, CardImageRef, OnboardingProfile } from "@pendi/types";
import type { BalanceCardSpec } from "../cards";
import { copy } from "../copy";
import { fakeClient, fakeCtx } from "../testing/fakes";
import { dispatchCommand } from "./index";

const REF: CardImageRef = {
  id: "c1",
  url: "https://pendi.test/api/cards/c1.png",
  alt: "Your hours.",
  expiresAt: "2099-01-01T00:00:00.000Z",
};

/**
 * Somebody who has set a social target of ZERO.
 *
 * That is a valid choice, respected in silence — `cycleDonutModel` simply omits
 * the row — and it is the case this fixture exists for: a command that rebuilt
 * four bars from a `QuotaReport` would draw it back and break a silence
 * somebody chose deliberately.
 */
const PROFILE = {
  age: 34,
  quotas: { sleepMin: 480, youTimeMin: 120, socialMin: 0 },
} as OnboardingProfile;

const DAY: BalanceDay = {
  date: "2026-08-11",
  balance: {
    sleepMin: 450,
    obligatedMin: 480,
    personalMin: 180,
    freeMin: 240,
    connectionMin: 0,
  },
} as BalanceDay;

/** The spec the card was asked for. Routed through a loosely-typed helper for
 *  the reason compare.test.ts does: a `vi.fn` with no declared parameters types
 *  its own `calls` as an empty tuple. */
function specOf(mint: ReturnType<typeof vi.fn>): BalanceCardSpec {
  return mint.mock.calls[0][0].spec as BalanceCardSpec;
}

/** What kind of card was asked for. */
function kindOf(mint: ReturnType<typeof vi.fn>): string {
  return mint.mock.calls[0][0].kind as string;
}

function ctxFor(
  over: { mint?: ReturnType<typeof vi.fn>; day?: BalanceDay | null } = {},
) {
  return fakeCtx({
    api: fakeClient({
      getProfile: async () => PROFILE,
      getBalanceHistory: async () =>
        over.day === null ? [] : [over.day ?? DAY],
      mintCardImage: over.mint ?? vi.fn(async () => REF),
    } as never),
  });
}

const run = (args: Record<string, unknown> = {}, over = {}) =>
  dispatchCommand(ctxFor(over), "balance", undefined, args);

describe("the bars are the engine's", () => {
  it("passes needRows through untouched, suppressed rows and all", async () => {
    const mint = vi.fn(async () => REF);
    await run({}, { mint });
    const spec = specOf(mint);

    // Computed independently here from the same inputs, so the assertion is
    // "these are the engine's rows" rather than "these are four rows that look
    // about right".
    const expected = cycleDonutModel({
      balance: DAY.balance,
      quota: null,
      profile: PROFILE,
      actuals: null,
    }).needRows;
    expect(spec.rows).toEqual(expected);

    // And the silence holds: a social target of zero means no social row, from
    // the engine, and nothing here puts one back.
    expect(
      spec.rows.some((r) => r.label.toLowerCase().includes("social")),
    ).toBe(false);
  });

  it("says each row in the engine's own words, not its own", async () => {
    const reply = await run();
    const rows = cycleDonutModel({
      balance: DAY.balance,
      quota: null,
      profile: PROFILE,
      actuals: null,
    }).needRows;
    for (const r of rows) {
      expect(reply.text).toContain(copy.balance.line(r.label, r.amount));
    }
  });

  it("passes no measured health, so a plan is never overwritten by a guess", async () => {
    // Reality wins over allotment by design, so a fabricated zero would not be
    // ignored — it would REPLACE the planned figure with a measurement that
    // never happened. A bot has no sensor, and absent is how it says so.
    const mint = vi.fn(async () => REF);
    await run({}, { mint });
    const withGuess = cycleDonutModel({
      balance: DAY.balance,
      quota: null,
      profile: PROFILE,
      actuals: null,
      measuredSleepMin: 0,
    }).needRows;
    const spec = specOf(mint);
    expect(spec.rows).not.toEqual(withGuess);
  });
});

describe("tense comes from the reader's own date", () => {
  it("is present continuous for today and past for a day behind it", async () => {
    const mint = vi.fn(async () => REF);
    // The fixture person's today is 2026-08-11.
    await run({}, { mint });
    expect(specOf(mint).tense).toBe("today");
    expect(kindOf(mint)).toBe("balance");
  });

  it("takes the same value the sentence beside it takes", async () => {
    // A picture that disagreed with its own caption about whether a day has
    // happened yet is the visible half of the bug this shares one value to
    // avoid.
    const mint = vi.fn(async () => REF);
    const past: BalanceDay = { ...DAY, date: "2026-08-04" };
    const reply = await dispatchCommand(
      ctxFor({ mint, day: past }),
      "balance",
      undefined,
      { date: "2026-08-04" },
    );
    expect(specOf(mint).tense).toBe("past");
    expect(reply.text).toContain("landed");
  });

  it("puts each day in its own tense in the words, not just on the card", async () => {
    // The two tests above read the tense off the CARD and, for `past`, one word
    // of the sentence. Nothing read the other two sentences at all, so the
    // mapping from tense to words was free to be wrong in either — and `ahead`
    // had no test reaching it whatsoever, on a branch a person gets simply by
    // asking about a day that has not arrived.
    //
    // "Landed" is the word that calls a cycle FINISHED, and only the middle row
    // here may say it. A day still unfolding and a day still to come have both
    // not landed, and either saying so is the same defect the card's shared
    // `tense` exists to prevent — one notch lower, in the half a person reads.
    //
    // The fixture person's today is 2026-08-11, and `tenseFor` anchors on
    // `ctx.zone.today()` rather than on anything in the row, so the three dates
    // below sit on that clock, behind it, and past it.
    for (const [date, tense, header] of [
      ["2026-08-11", "today", "How today's shaping up — Tue 11 Aug:"],
      ["2026-08-04", "past", "How Tue 4 Aug landed:"],
      ["2026-08-18", "ahead", "How Tue 18 Aug is shaped:"],
    ] as const) {
      const mint = vi.fn(async () => REF);
      const reply = await dispatchCommand(
        ctxFor({ mint, day: { ...DAY, date } }),
        "balance",
        undefined,
        { date },
      );
      expect(specOf(mint).tense, date).toBe(tense);
      expect(reply.text.split("\n")[0], date).toBe(header);
    }
  });
});

describe("what it says when there is nothing to draw", () => {
  it("meets a missing profile with the same sentence /day does", async () => {
    const ctx = fakeCtx({
      api: fakeClient({ getProfile: async () => null } as never),
    });
    const reply = await dispatchCommand(ctx, "balance", undefined, {});
    // One situation, one sentence: two different lines about a person not
    // having set Pendi up would read as two different problems.
    expect(reply.text).toBe(copy.day.noProfile());
    expect(reply.actions?.[0].url).toBe("https://pendi.test/app");
  });

  it("calls an unshaped cycle an open day, not an empty one", async () => {
    const reply = await run({}, { day: null });
    expect(reply.text).toBe(copy.balance.empty("2026-08-11"));
  });
});

describe("the picture", () => {
  it("warns before it can be moved, and only when there is one", async () => {
    const drawn = await run();
    expect(drawn.text).toContain(copy.card.publishes());
    expect(drawn.card?.image?.url).toBe(REF.url);
    expect(drawn.accent).toBeDefined();

    const mint = vi.fn(async () => {
      throw new Error("renderer down");
    });
    const bare = await run({}, { mint });
    expect(bare.card?.image).toBeUndefined();
    expect(bare.accent).toBeUndefined();
    expect(bare.text).not.toContain(copy.card.publishes());
    expect(bare.text).toContain(copy.card.noPicture());
    // The answer is still whole — every row is still in the words.
    const rows = cycleDonutModel({
      balance: DAY.balance,
      quota: null,
      profile: PROFILE,
      actuals: null,
    }).needRows;
    for (const r of rows) {
      expect(bare.text).toContain(copy.balance.line(r.label, r.amount));
    }
  });
});
