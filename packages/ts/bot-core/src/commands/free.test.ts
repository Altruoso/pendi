import { describe, expect, it, vi } from "vitest";
import { PendiApiError } from "@pendi/client";
import { fakeClient, fakeCtx } from "../testing/fakes";
import { resolveLeaf } from "./index";

function run(api: Record<string, unknown>, args: unknown) {
  const found = resolveLeaf("free", undefined);
  if (!found?.leaf.handler) throw new Error("no /free handler");
  return found.leaf.handler(
    fakeCtx({ api: fakeClient(api as never) }),
    args as Record<string, unknown>,
  );
}

const TAGGED = { user: { platformUserId: "999", display: "@sam" } };

describe("/free — the two failures that must be indistinguishable", () => {
  it("says the same thing when the person has not connected Pendi", async () => {
    const reply = await run(
      {
        lookupIntegrationUser: async () => {
          throw new PendiApiError(404, "not found");
        },
      },
      TAGGED,
    );
    expect(reply.text).toContain("can't see a shared calendar with them yet");
  });

  it("says the same thing when they are connected but not your friend", async () => {
    // The API answers the lookup only for an accepted friendship, so this case
    // ALSO arrives as a 404 — from the same call.
    const reply = await run(
      {
        lookupIntegrationUser: async () => {
          throw new PendiApiError(404, "not found");
        },
      },
      TAGGED,
    );
    expect(reply.text).toContain("can't see a shared calendar with them yet");
  });

  it("says the same thing when the friendship lapses between the two calls", async () => {
    const reply = await run(
      {
        lookupIntegrationUser: async () => ({ userId: "user:2", name: "Sam" }),
        getMutualAvailability: async () => {
          throw new PendiApiError(404, "not found");
        },
      },
      TAGGED,
    );
    expect(reply.text).toContain("can't see a shared calendar with them yet");
  });

  it("produces one identical string for all three, byte for byte", async () => {
    // The property, stated as a property. If these ever diverge, pasting
    // platform ids becomes a way to learn which of them are Pendi users.
    const notLinked = await run(
      {
        lookupIntegrationUser: async () => {
          throw new PendiApiError(404, "no such link");
        },
      },
      TAGGED,
    );
    const notFriends = await run(
      {
        lookupIntegrationUser: async () => ({ userId: "user:2", name: "Sam" }),
        getMutualAvailability: async () => {
          throw new PendiApiError(404, "not friends");
        },
      },
      TAGGED,
    );

    expect(notLinked.text).toBe(notFriends.text);
    // And neither leaks the server's own wording, which DOES differ.
    expect(notLinked.text).not.toContain("no such link");
    expect(notFriends.text).not.toContain("not friends");
  });

  it("never reveals whether the account exists", async () => {
    const reply = await run(
      {
        lookupIntegrationUser: async () => {
          throw new PendiApiError(404, "not found");
        },
      },
      TAGGED,
    );
    const text = reply.text.toLowerCase();
    for (const leak of [
      "exists",
      "no such user",
      "not a pendi user",
      "unknown user",
    ]) {
      expect(text).not.toContain(leak);
    }
  });

  it("re-throws anything that is not a 404, rather than hiding a real fault", async () => {
    await expect(
      run(
        {
          lookupIntegrationUser: async () => {
            throw new PendiApiError(500, "database on fire");
          },
        },
        TAGGED,
      ),
    ).rejects.toThrow();
  });
});

describe("/free — the happy path", () => {
  it("groups shared windows by day", async () => {
    const reply = await run(
      {
        lookupIntegrationUser: async () => ({ userId: "user:2", name: "Sam" }),
        getMutualAvailability: async () => [
          { date: "2026-08-11", start: "09:00", end: "10:30" },
          { date: "2026-08-11", start: "14:00", end: "15:00" },
          { date: "2026-08-12", start: "11:00", end: "12:00" },
        ],
      },
      TAGGED,
    );
    expect(reply.text).toContain("2026-08-11: 09:00–10:30, 14:00–15:00");
    expect(reply.text).toContain("2026-08-12: 11:00–12:00");
    // A heading that names the window, because "no gaps" means something
    // different over two days than over a fortnight. The days themselves stay
    // in the words: as fields they would be clamped to `cardFields` with no
    // overflow path, and a fortnight would lose its last four days.
    expect(reply.card?.title).toBe("You and @sam — the next 7 days");
    expect(reply.card?.fields).toBeUndefined();
  });

  it("prefers the display name the platform gave over the account's", async () => {
    const reply = await run(
      {
        lookupIntegrationUser: async () => ({
          userId: "user:2",
          name: "Samantha",
        }),
        getMutualAvailability: async () => [
          { date: "2026-08-11", start: "09:00", end: "10:00" },
        ],
      },
      TAGGED,
    );
    expect(reply.text).toContain("@sam");
  });

  it("calls a one-day window today, because that is the day it means", async () => {
    const reply = await run(
      {
        getFreeGaps: async () => [{ start: "09:00", end: "11:00" }],
      },
      { days: 1 },
    );
    expect(reply.card?.title).toBe("Your free time — today");
  });

  it("takes no overlap in its stride", async () => {
    const reply = await run(
      {
        lookupIntegrationUser: async () => ({ userId: "user:2", name: "Sam" }),
        getMutualAvailability: async () => [],
      },
      TAGGED,
    );
    expect(reply.text).toContain("it happens");
    // No blame, no suggestion that anybody is too busy.
    expect(reply.text.toLowerCase()).not.toContain("unfortunately");
  });

  it("passes the requested window through", async () => {
    const getMutualAvailability = vi.fn(async () => []);
    await run(
      {
        lookupIntegrationUser: async () => ({ userId: "user:2", name: "Sam" }),
        getMutualAvailability,
      },
      { ...TAGGED, days: 3 },
    );
    expect(getMutualAvailability).toHaveBeenCalledWith("user:2", 3);
  });

  it("answers for you alone when nobody is tagged", async () => {
    const reply = await run(
      {
        getFreeGaps: async (date: string) =>
          date === "2026-08-11" ? [{ start: "09:00", end: "11:00" }] : [],
      },
      { days: 2 },
    );
    expect(reply.text).toContain("When you're free");
    expect(reply.text).toContain("2026-08-11: 09:00–11:00");
    // Two days is today and tomorrow — "the next 2 days" is stilted AND wrong
    // about which days it means, since the window starts today.
    expect(reply.card?.title).toBe("Your free time — today and tomorrow");
    expect(reply.card?.fields).toBeUndefined();
  });

  it("does not answer 'no free time' when it could not reach the server at all", async () => {
    // Swallowing per-day failures is right when the others answered. When ALL
    // of them fail, the same swallow renders an outage as a confident "no
    // shared gaps this week" — a wrong answer to a question we never got to ask.
    await expect(
      run(
        {
          getFreeGaps: async () => {
            throw new Error("network down");
          },
        },
        { days: 3 },
      ),
    ).rejects.toThrow("network down");
  });

  it("does not let one unreadable day cost the others", async () => {
    const reply = await run(
      {
        getFreeGaps: async (date: string) => {
          if (date === "2026-08-11") throw new Error("boom");
          return [{ start: "13:00", end: "14:00" }];
        },
      },
      { days: 2 },
    );
    expect(reply.text).toContain("2026-08-12: 13:00–14:00");
  });
});
