// `/allowance` — the four readings, and the one that is easiest to get wrong.
//
// The case worth the most care is a FREE account: its stored budget is 0, which
// makes `exhausted` trivially true from minute one. Read in the wrong order that
// prints "you have used up your allowance" at somebody who never had one — a
// sentence that is both false and slightly accusing, produced by code that looks
// correct. Entitlement is checked first, and this file is what says so.

import { describe, expect, it, vi } from "vitest";
import type { CardImageRef, EntitlementDTO } from "@pendi/types";
import type { AllowanceCardSpec } from "../cards";
import { copy } from "../copy";
import { RecordingLog, fakeClient, fakeCtx } from "../testing/fakes";
import { dispatchCommand } from "./index";
import { words } from "./allowance.command";

const REF: CardImageRef = {
  id: "c1",
  url: "https://pendi.test/api/cards/c1.png",
  alt: "Pendi AI — 78% of your limit left, over the last 30 days.",
  expiresAt: "2099-01-01T00:00:00.000Z",
};

function ent(over: Partial<EntitlementDTO> = {}): EntitlementDTO {
  return {
    aiEntitled: true,
    tier: "personal",
    managementPlatform: "web",
    manageOn: "web",
    usage: {
      tokensUsed: 22_000,
      tokenBudget: 100_000,
      periodDays: 30,
      exhausted: false,
    },
    ...over,
  } as EntitlementDTO;
}

/** The spec and the kind the card was asked for — see balance.test.ts for why
 *  these go through a loosely-typed helper. */
function specOf(mint: ReturnType<typeof vi.fn>): AllowanceCardSpec {
  return mint.mock.calls[0][0].spec as AllowanceCardSpec;
}

function kindOf(mint: ReturnType<typeof vi.fn>): string {
  return mint.mock.calls[0][0].kind as string;
}

function run(e: EntitlementDTO, mint?: ReturnType<typeof vi.fn>) {
  return dispatchCommand(
    fakeCtx({
      api: fakeClient({
        getEntitlement: async () => e,
        mintCardImage: mint ?? vi.fn(async () => REF),
      } as never),
    }),
    "allowance",
    undefined,
    {},
  );
}

describe("free is not zero left", () => {
  it("never calls an unentitled account exhausted, whatever the meter says", async () => {
    // The exact shape a free account arrives in: no entitlement, a budget of
    // zero, and `exhausted` already true. Anything that consulted the meter
    // first would print the spent line here.
    const reply = await run(
      ent({
        aiEntitled: false,
        usage: {
          tokensUsed: 0,
          tokenBudget: 0,
          periodDays: 30,
          exhausted: true,
        },
      }),
    );
    expect(reply.text).toContain(copy.allowance.off());
    expect(reply.text).not.toContain("limit for now");
    // And the door, because this is the one reading where a plan is the answer
    // to the question rather than a sell.
    expect(reply.actions?.[0].url).toBe("https://pendi.test/plans");
  });

  it("shows an entitled person no plans at all, spent or not", async () => {
    // Selling to somebody who is already paying is the thing the 429's own
    // constant forbids, and reaching the limit is precisely when the temptation
    // arrives.
    const spent = await run(
      ent({
        usage: {
          tokensUsed: 100_000,
          tokenBudget: 100_000,
          periodDays: 30,
          exhausted: true,
        },
      }),
    );
    expect(spent.text).toContain(copy.allowance.spent());
    expect(spent.actions ?? []).toHaveLength(0);
    expect(spent.text.toLowerCase()).not.toContain("upgrade");
  });
});

describe("the four readings", () => {
  it("says a share and a window, and never a token count or a date", () => {
    const text = words({ entitled: true, usage: ent().usage });
    expect(text).toBe(copy.allowance.left(78, 30));
    // The window is the one just ELAPSED: `tokensUsed` is spend already on the
    // clock, over a period that rolls rather than resets. It needs a literal of
    // its own, because every positive assertion on this line — here and in the
    // tests below — compares it to the same copy function that produced it, so a
    // direction flipped in the copy moves both sides together and stays green.
    expect(text).toContain("the last 30 days");
    // Tokens are a unit nobody thinks in and render nowhere else in the
    // product; a rolling window has no reset to name.
    for (const leak of ["22000", "100000", "token", "resets", "renews"]) {
      expect(text.toLowerCase()).not.toContain(leak);
    }
  });

  it("tells 'nothing is metered' apart from 'no limit'", () => {
    // Two different statements. Nobody counting is not the same as counting
    // with no bound, and collapsing them would tell a self-hoster with payments
    // unconfigured that they have unlimited use of something nobody configured.
    expect(words({ entitled: true })).toBe(copy.allowance.unmetered());
    expect(
      words({
        entitled: true,
        usage: {
          tokensUsed: 5,
          tokenBudget: null,
          periodDays: 30,
          exhausted: false,
        },
      }),
    ).toBe(copy.allowance.uncapped());
  });

  it("clamps the share away from both ends", () => {
    // A remainder that rounds to 0 would print "0%" at somebody who still has
    // room; a barely-touched allowance that rounds to 100 would print "100%" at
    // somebody who has spent some. Both are guarantees about a number nobody
    // would ever see.
    const at = (used: number) =>
      words({
        entitled: true,
        usage: {
          tokensUsed: used,
          tokenBudget: 100_000,
          periodDays: 30,
          exhausted: false,
        },
      });
    expect(at(99_999)).toBe(copy.allowance.left(1, 30));
    expect(at(1)).toBe(copy.allowance.left(99, 30));
    // Only an untouched allowance reaches a hundred.
    expect(at(0)).toBe(copy.allowance.left(100, 30));
  });

  it("takes 'spent' from the server's own word, not from arithmetic alone", () => {
    // `exhausted` is what the API gates the 429 on, so following it is what
    // makes the picture, this sentence and the product agree about whether
    // somebody is limited — rather than agreeing by coincidence.
    const flagged = words({
      entitled: true,
      usage: {
        tokensUsed: 10,
        tokenBudget: 100_000,
        periodDays: 30,
        exhausted: true,
      },
    });
    expect(flagged).toBe(copy.allowance.spent());
  });
});

describe("one word for one thing", () => {
  it("calls the bound a limit here and in the 429, because it is one bound", () => {
    // Three surfaces described this quantity three ways before: the app said
    // limit, the card said limit, and the bot's own 429 said "used up this
    // stretch's chat". A reader who meets all three concludes there are three
    // quantities.
    expect(copy.allowance.spent().toLowerCase()).toContain("limit");
    expect(copy.ai.quota().toLowerCase()).toContain("limit");
    // The second sentence of `spent` is the load-bearing half its docstring
    // says it is, and its direction is one token wide. Every other assertion on
    // it — `toContain(copy.allowance.spent())` and `toBe(copy.allowance.spent())`
    // — compares the line to the function that produced it, so flipping "next"
    // to "last" moved both sides together and stayed green.
    //
    // The window ROLLS: nothing renews on a date, use falls off the back of it,
    // and the refill is therefore always ahead. Telling somebody who has just
    // hit their limit that it freed up in the past leaves them nothing to do.
    expect(copy.allowance.spent()).toContain("over the next few days");
    // And the 429 names the door that answers what it provokes.
    expect(copy.ai.quota()).toContain("/allowance");
  });
});

describe("the picture", () => {
  it("hands the card exactly what the entitlement said", async () => {
    const mint = vi.fn(async () => REF);
    const e = ent();
    await run(e, mint);
    const spec = specOf(mint);
    expect(kindOf(mint)).toBe("allowance");
    expect(spec.entitled).toBe(true);
    // Passed through whole rather than picked apart, so the card and this
    // command cannot come to disagree about what the numbers were.
    expect(spec.usage).toEqual(e.usage);
    // No note: the card supplies the line the spent state needs to stay warm,
    // and a bot has nothing warmer to add.
    expect(spec.note).toBeUndefined();
  });

  it("still answers completely when the mint does not", async () => {
    const mint = vi.fn(async () => {
      throw new Error("no route yet");
    });
    const reply = await run(ent(), mint);
    expect(reply.card?.image).toBeUndefined();
    expect(reply.accent).toBeUndefined();
    expect(reply.text).toContain(copy.allowance.left(78, 30));
    expect(reply.text).toContain(copy.card.noPicture());
  });

  it("tells the operator why there is no picture", async () => {
    // The person is told, warmly, that there is no picture. Nobody is told WHY
    // unless this line exists — and a mint refused on every call looks exactly
    // like a deployment that draws no cards.
    const log = new RecordingLog();
    const refusal = new Error("no route yet");
    await dispatchCommand(
      fakeCtx({
        log,
        api: fakeClient({
          getEntitlement: async () => ent(),
          mintCardImage: async () => {
            throw refusal;
          },
        } as never),
      }),
      "allowance",
      undefined,
      {},
    );

    const refused = log.lines.find((l) => l.event === "card mint refused");
    expect(refused?.err).toBe(refusal);
    expect(refused?.fields?.kind).toBe("allowance");
  });
});

describe("what the operator sees", () => {
  it("says what came back and whether it drew", async () => {
    // The two questions a stuck `/allowance` needs answered: did the read
    // return, and did the mint. Their absence is the diagnosis.
    const log = new RecordingLog();
    await dispatchCommand(
      fakeCtx({
        log,
        api: fakeClient({
          getEntitlement: async () => ent(),
          mintCardImage: async () => REF,
        } as never),
      }),
      "allowance",
      undefined,
      {},
    );

    expect(log.events()).toEqual(["allowance read", "allowance card"]);
    expect(log.lines[0]?.fields).toMatchObject({
      entitled: true,
      metered: true,
    });
    expect(log.lines[1]?.fields).toMatchObject({ drawn: true });
  });
});
