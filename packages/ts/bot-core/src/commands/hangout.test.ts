// `/hangout` — the circle boundary, the overlap, and the answer you have left
// to give.
//
// The boundary is the part worth guarding hardest. A Discord channel is not a
// Pendi circle, and every branch that could quietly pretend otherwise — no
// circles, several circles, a circle of one, a circle nobody shares with — has
// to produce a warm door rather than an empty list or an error.

import { describe, expect, it, vi } from "vitest";
import { PendiApiError } from "@pendi/client";
import type { Circle, Hangout } from "@pendi/types";
import { dispatchAction } from "../actions";
import { decodeAction, encodeAction, pageCursorBudget } from "../actions/codec";
import { CONSERVATIVE_LIMITS, DISCORD_LIMITS } from "../limits";
import { degrade } from "../replies";
import type { Reply, ReplyCapabilities } from "../replies";
import { fakeClient, fakeCtx, RICH_CAPS, TEXT_CAPS } from "../testing/fakes";
import { dispatchCommand } from "./index";
import { cursorFor, parseHangoutCursor } from "./hangout.command";

const CARD_CAPS: ReplyCapabilities = {
  ...RICH_CAPS,
  maxButtons: DISCORD_LIMITS.buttons,
  limits: DISCORD_LIMITS,
};

function user(id: string, name: string) {
  return { id, name, email: `${name.toLowerCase()}@example.test` };
}

function circle(over: Partial<Circle> = {}): Circle {
  return {
    id: "circle:1",
    name: "Sunday crew",
    role: "owner",
    shareAvailability: true,
    members: [
      { user: user("user:1", "You"), role: "owner" },
      { user: user("user:2", "Sam"), role: "member" },
    ],
    pendingInvites: [],
    createdAt: "2026-08-01T00:00:00.000Z",
    ...over,
  } as Circle;
}

function hangout(over: Partial<Hangout> = {}): Hangout {
  return {
    id: "hangout:1",
    circleId: "circle:1",
    title: "Board games",
    organizer: user("user:2", "Sam"),
    startLocal: "19:00",
    durationMin: 120,
    recurrence: { kind: "once", date: "2026-08-14" },
    myRsvp: "pending",
    rsvps: [],
    createdAt: "2026-08-11T00:00:00.000Z",
    ...over,
  } as Hangout;
}

function run(
  sub: string,
  args: Record<string, unknown>,
  api: Record<string, unknown>,
  caps: ReplyCapabilities = CARD_CAPS,
): Promise<Reply> {
  return dispatchCommand(
    fakeCtx({ caps, api: fakeClient(api as never) }),
    "hangout",
    sub,
    args,
  );
}

describe("a guild channel is not a circle", () => {
  it("meets somebody with no circles with an invitation, not an empty list", async () => {
    const reply = await run("when", {}, { getCircles: async () => [] });
    // The confusion said out loud: the channel's members are not the group.
    expect(reply.text).toContain("not this channel's members");
    expect(reply.text).toContain("Pendi app");
  });

  it("names the circles rather than guessing which one was meant", async () => {
    const reply = await run(
      "when",
      {},
      {
        getCircles: async () => [
          circle({ id: "circle:1", name: "Sunday crew" }),
          circle({ id: "circle:2", name: "Book club" }),
        ],
      },
    );
    expect(reply.text).toContain("Sunday crew");
    expect(reply.text).toContain("Book club");
  });

  it("needs no naming when there is only one", async () => {
    const reply = await run(
      "when",
      {},
      {
        getCircles: async () => [circle()],
        getCircleAvailability: async () => ({
          members: [
            { userId: "user:1", shares: true },
            { userId: "user:2", shares: true },
          ],
          windows: [
            {
              date: "2026-08-14",
              start: "18:00",
              end: "20:00",
              userIds: ["user:1", "user:2"],
            },
          ],
        }),
      },
    );
    expect(reply.text).toContain("Fri 14 Aug 18:00–20:00");
  });

  it("heads a lookahead read with a lookahead window", async () => {
    // `getCircleAvailability(circle.id, days)` asks what is still to COME, so
    // all three strings describing that read — the header, the empty line and
    // the card title — have to point forward together.
    //
    // Nothing asserted this, and a helper added for a retrospective header
    // elsewhere was applied here by a too-broad substitution: the reply read
    // "When Sunday crew is free — the last 7 days:" beneath a card titled
    // "Sunday crew — the next 7 days". Neither the type checker nor the suite
    // noticed, because both spellings are a valid string in a valid slot.
    //
    // Seven, because that is this surface's own number — `MAX_DAYS` is 7 and
    // the API computes at most a week of circle windows. The retrospective
    // header the helper was written for runs over fourteen, which is
    // `compare.command.ts`'s `WINDOW_DAYS` and belongs to a different read.
    // Worth saying inside the very test that guards the seam: an account of
    // this bug that reached for 14 here would be making the same substitution
    // in prose that the code made in a string.
    const reply = await run(
      "when",
      {},
      {
        getCircles: async () => [circle()],
        getCircleAvailability: async () => ({
          members: [
            { userId: "user:1", shares: true },
            { userId: "user:2", shares: true },
          ],
          windows: [
            {
              date: "2026-08-14",
              start: "18:00",
              end: "20:00",
              userIds: ["user:1", "user:2"],
            },
          ],
        }),
      },
    );
    expect(reply.text.split("\n")[0]).toBe(
      "When Sunday crew is free — the next 7 days:",
    );
    // The card TOO, and it needs its own assertion: the title is on
    // `reply.card`, so a `not.toContain` over `reply.text` cannot see it, and
    // flipping `windowCard` alone would leave this test green. The bug being
    // guarded is a DISAGREEMENT between the two, so both have to be read.
    expect(reply.card?.title).toBe("Sunday crew — the next 7 days");
    expect(reply.text).not.toContain("the last");
  });

  it("says a circle of one needs people before it needs a calendar", async () => {
    const reply = await run(
      "when",
      {},
      {
        getCircles: async () => [
          circle({ members: [{ user: user("user:1", "You"), role: "owner" }] }),
        ],
      },
    );
    expect(reply.text).toContain("only one in");
  });
});

describe("the overlap", () => {
  it("says how much of the circle each window suits", async () => {
    const reply = await run(
      "when",
      {},
      {
        getCircles: async () => [
          circle({
            members: [
              { user: user("user:1", "You"), role: "owner" },
              { user: user("user:2", "Sam"), role: "member" },
              { user: user("user:3", "Ada"), role: "member" },
            ],
          }),
        ],
        getCircleAvailability: async () => ({
          members: [
            { userId: "user:1", shares: true },
            { userId: "user:2", shares: true },
            { userId: "user:3", shares: false },
          ],
          windows: [
            {
              date: "2026-08-14",
              start: "18:00",
              end: "20:00",
              userIds: ["user:1", "user:2"],
            },
          ],
        }),
      },
    );
    // A window that suits two of three is a different proposition from one that
    // suits all three, and the line says which.
    expect(reply.text).toContain("2 of 3 free");
  });

  it("tells 'nobody has shared' apart from 'no overlap this week'", async () => {
    const nobody = await run(
      "when",
      {},
      {
        getCircles: async () => [circle()],
        getCircleAvailability: async () => ({
          members: [
            { userId: "user:1", shares: false },
            { userId: "user:2", shares: false },
          ],
          windows: [],
        }),
      },
    );
    expect(nobody.text).toContain("sharing");

    const busy = await run(
      "when",
      {},
      {
        getCircles: async () => [circle()],
        getCircleAvailability: async () => ({
          members: [
            { userId: "user:1", shares: true },
            { userId: "user:2", shares: true },
          ],
          windows: [],
        }),
      },
    );
    expect(busy.text).toContain("wider window");
    // And it points the same way as the other two strings over this read.
    //
    // This needs asserting HERE rather than beside them, because `noWindows` is
    // the `windows.length === 0` branch: it can never share a reply with the
    // header or the card title, so the disagreement the lookahead test above
    // watches for is one this string is structurally unable to take part in.
    // Its claim is one-sided, and so is its guard.
    //
    // "wider window" alone does not pin it. That phrase sits outside the window
    // helper's output, so swapping `window(days)` for `pastWindow(days)` leaves
    // the line above green while the bot offers to search wider than "the last
    // 7 days" — of a week that has not happened yet.
    expect(busy.text).toContain("the next 7 days");
    expect(busy.text).not.toContain("the last");
  });

  it("never names who has not shared", async () => {
    // Sharing is a choice; reading out the list of people who declined would
    // turn a preference into a scoreboard.
    const reply = await run(
      "when",
      {},
      {
        getCircles: async () => [circle()],
        getCircleAvailability: async () => ({
          members: [
            { userId: "user:1", shares: true },
            { userId: "user:2", shares: false },
          ],
          windows: [],
        }),
      },
    );
    expect(reply.text).not.toContain("Sam");
  });
});

describe("planning", () => {
  it("sends the clock in the person's own zone, with the date beside it", async () => {
    const createHangout = vi.fn(async () => hangout());
    const reply = await run(
      "plan",
      { what: "Board games", when: "friday 19:00" },
      { getCircles: async () => [circle()], createHangout },
    );
    // `startLocal` is a wall clock, so it is the person's — never a UTC
    // conversion, which is what the parser resolving in `ctx.zone` is for.
    expect(createHangout).toHaveBeenCalledWith("circle:1", {
      title: "Board games",
      startLocal: "19:00",
      durationMin: 90,
      recurrence: { kind: "once", date: "2026-08-14" },
    });
    // And the echo names the evening, so a misread is catchable before nobody
    // turns up.
    expect(reply.text).toContain("Friday 14 August at 19:00");
  });

  it("writes nothing when it could not read the time", async () => {
    const createHangout = vi.fn(async () => hangout());
    const reply = await run(
      "plan",
      { what: "Board games", when: "sometime soonish" },
      { getCircles: async () => [circle()], createHangout },
    );
    expect(createHangout).not.toHaveBeenCalled();
    expect(reply.text).toContain("tomorrow 9am");
  });

  it("offers the organiser no answer, having already counted them in", async () => {
    const reply = await run(
      "plan",
      { what: "Board games", when: "friday 19:00" },
      {
        getCircles: async () => [circle()],
        createHangout: async () => hangout(),
      },
    );
    expect(reply.actions).toBeUndefined();
  });
});

describe("the board", () => {
  it("holds one plan a page, with both answers on it", async () => {
    const reply = await run(
      "list",
      {},
      {
        getCircles: async () => [circle()],
        getHangouts: async () => [
          hangout({ id: "hangout:1" }),
          hangout({ id: "hangout:2", title: "Cinema" }),
        ],
      },
    );
    expect(reply.card?.title).toBe("Board games");
    expect(reply.actions?.map((a) => a.action)).toEqual([
      { kind: "hangout.rsvp", hangoutId: "hangout:1", going: true },
      { kind: "hangout.rsvp", hangoutId: "hangout:1", going: false },
    ]);
    expect(reply.paging?.pageCount).toBe(2);
  });

  it("does not list the circles twice in one turn", async () => {
    // `resolveCircle` already read them; the page renderer takes that read
    // rather than repeating it. The button path, which holds only an id, still
    // does its own — that is how it notices somebody has left.
    const getCircles = vi.fn(async () => [circle()]);
    await run("list", {}, { getCircles, getHangouts: async () => [hangout()] });
    expect(getCircles).toHaveBeenCalledTimes(1);
  });

  it("never asks a question it already has the answer to", async () => {
    const going = await run(
      "list",
      {},
      {
        getCircles: async () => [circle()],
        getHangouts: async () => [hangout({ myRsvp: "going" })],
      },
    );
    expect(going.actions?.map((a) => a.action)).toEqual([
      { kind: "hangout.rsvp", hangoutId: "hangout:1", going: false },
    ]);

    // Changing your mind stays possible in both directions.
    const declined = await run(
      "list",
      {},
      {
        getCircles: async () => [circle()],
        getHangouts: async () => [hangout({ myRsvp: "declined" })],
      },
    );
    expect(declined.actions?.map((a) => a.action)).toEqual([
      { kind: "hangout.rsvp", hangoutId: "hangout:1", going: true },
    ]);
  });

  it("leaves a night that has already been off the board", async () => {
    // `listByCircle` answers newest-CREATED first with no date filter, so page
    // one was frequently an evening that had already happened — offering "I'm
    // in" for it, and counting it in the header as planned.
    const reply = await run(
      "list",
      {},
      {
        getCircles: async () => [circle()],
        getHangouts: async () => [
          hangout({
            id: "hangout:1",
            title: "Last Tuesday",
            recurrence: { kind: "once", date: "2026-08-04" },
          }),
          hangout({
            id: "hangout:2",
            title: "Board games",
            recurrence: { kind: "once", date: "2026-08-14" },
          }),
        ],
      },
    );
    expect(reply.card?.title).toBe("Board games");
    // The header counts what it shows, not what came back.
    expect(reply.text).toContain("1 thing");
    expect(reply.paging).toBeUndefined();
  });

  it("keeps a weekly ritual on the board forever", async () => {
    // A ritual recurs, so it is never elapsed however old its anchor is.
    const reply = await run(
      "list",
      {},
      {
        getCircles: async () => [circle()],
        getHangouts: async () => [
          hangout({
            recurrence: {
              kind: "weekly",
              days: ["MO"],
              anchorDate: "2020-01-06",
            },
          }),
        ],
      },
    );
    expect(reply.card?.title).toBe("Board games");
  });

  it("says the board is empty when every plan on it has been", async () => {
    const reply = await run(
      "list",
      {},
      {
        getCircles: async () => [circle()],
        getHangouts: async () => [
          hangout({ recurrence: { kind: "once", date: "2026-08-04" } }),
        ],
      },
    );
    expect(reply.text).toContain("Nothing planned");
  });

  it("puts rituals first, then the soonest night — the app's own order", async () => {
    const reply = await run(
      "list",
      {},
      {
        getCircles: async () => [circle()],
        getHangouts: async () => [
          hangout({
            id: "hangout:1",
            title: "Later one-off",
            recurrence: { kind: "once", date: "2026-08-20" },
          }),
          hangout({
            id: "hangout:2",
            title: "Weekly ritual",
            recurrence: {
              kind: "weekly",
              days: ["MO"],
              anchorDate: "2026-08-10",
            },
          }),
          hangout({
            id: "hangout:3",
            title: "Sooner one-off",
            recurrence: { kind: "once", date: "2026-08-14" },
          }),
        ],
      },
    );
    expect(reply.card?.title).toBe("Weekly ritual");
    const second = await run(
      "list",
      { page: 2 },
      {
        getCircles: async () => [circle()],
        getHangouts: async () => [
          hangout({
            id: "hangout:1",
            title: "Later one-off",
            recurrence: { kind: "once", date: "2026-08-20" },
          }),
          hangout({
            id: "hangout:2",
            title: "Weekly ritual",
            recurrence: {
              kind: "weekly",
              days: ["MO"],
              anchorDate: "2026-08-10",
            },
          }),
          hangout({
            id: "hangout:3",
            title: "Sooner one-off",
            recurrence: { kind: "once", date: "2026-08-14" },
          }),
        ],
      },
    );
    expect(second.card?.title).toBe("Sooner one-off");
  });

  it("counts who is in against the CIRCLE, not against the rows that exist", async () => {
    // A member added after the plan was made has no RSVP row yet. Counting
    // against the rows would quietly report a smaller group than the one
    // being invited.
    const reply = await run(
      "list",
      {},
      {
        getCircles: async () => [
          circle({
            members: [
              { user: user("user:1", "You"), role: "owner" },
              { user: user("user:2", "Sam"), role: "member" },
              { user: user("user:3", "Ada"), role: "member" },
            ],
          }),
        ],
        getHangouts: async () => [
          hangout({
            rsvps: [{ user: user("user:2", "Sam"), status: "going" }],
          }),
        ],
      },
    );
    const values = (reply.card?.fields ?? []).map((f) => f.value);
    expect(values).toContain("1 of 3 in");
  });

  it("distinguishes a repeating plan from a one-off at a glance", async () => {
    const reply = await run(
      "list",
      {},
      {
        getCircles: async () => [circle()],
        getHangouts: async () => [
          hangout({
            recurrence: {
              kind: "weekly",
              days: ["MO", "WE"],
              anchorDate: "2026-08-10",
            },
          }),
        ],
      },
    );
    const values = (reply.card?.fields ?? []).map((f) => f.value);
    expect(values).toContain("Every Mon, Wed at 19:00");
  });

  it("answers a circle you have since left", async () => {
    const reply = await dispatchAction(
      fakeCtx({ api: fakeClient({ getCircles: async () => [] } as never) }),
      { kind: "page.turn", cursor: "hg:circle:1", page: 1 },
    );
    expect(reply.text).toContain("not in that circle");
  });
});

describe("answering", () => {
  it("writes the answer the button carried", async () => {
    const respondHangout = vi.fn(async () => hangout({ myRsvp: "going" }));
    const reply = await dispatchAction(
      fakeCtx({ api: fakeClient({ respondHangout } as never) }),
      { kind: "hangout.rsvp", hangoutId: "hangout:1", going: true },
    );
    expect(respondHangout).toHaveBeenCalledWith("hangout:1", "going");
    expect(reply.text).toContain("You're in");
  });

  it("declines without a word of reproach", async () => {
    const reply = await dispatchAction(
      fakeCtx({
        api: fakeClient({
          respondHangout: async () => hangout({ myRsvp: "declined" }),
        } as never),
      }),
      { kind: "hangout.rsvp", hangoutId: "hangout:1", going: false },
    );
    expect(reply.text).toContain("No bother");
  });

  it("answers a plan that has been called off", async () => {
    const reply = await dispatchAction(
      fakeCtx({
        api: fakeClient({
          respondHangout: async () => {
            throw new PendiApiError(404, "gone", {});
          },
        } as never),
      }),
      { kind: "hangout.rsvp", hangoutId: "hangout:1", going: true },
    );
    expect(reply.text).toContain("isn't there any more");
  });

  it("settles an ambiguous plan in one tap, carrying the answer already given", async () => {
    // `going` is a REQUIRED argument, so only the PLAN was ever ambiguous. This
    // branch used to print lines to retype, justified by "the answer has two
    // values, so a menu could only ever offer half of it" — but the second
    // value was in hand, and the row's action carries the whole thing.
    const reply = await run(
      "rsvp",
      { what: "board", going: true, circle: "sunday" },
      {
        getCircles: async () => [
          circle({ id: "circle:1", name: "Sunday crew" }),
          circle({ id: "circle:2", name: "Book club" }),
        ],
        getHangouts: async () => [
          hangout({ id: "hangout:1", title: "Board games" }),
          hangout({ id: "hangout:2", title: "Board games night" }),
        ],
      },
    );
    expect(reply.choices?.options.map((o) => o.action)).toEqual([
      { kind: "hangout.rsvp", hangoutId: "hangout:1", going: true },
      { kind: "hangout.rsvp", hangoutId: "hangout:2", going: true },
    ]);
    // The placeholder names the answer, because the rows write it.
    expect(reply.choices?.placeholder).toBe("Pick the one you're in for");
  });

  it("carries the answer's other value through the picker just as exactly", async () => {
    const reply = await run(
      "rsvp",
      { what: "board", going: false, circle: "sunday" },
      {
        getCircles: async () => [
          circle({ id: "circle:1", name: "Sunday crew" }),
        ],
        getHangouts: async () => [
          hangout({ id: "hangout:1", title: "Board games" }),
          hangout({ id: "hangout:2", title: "Board games night" }),
        ],
      },
    );
    expect(reply.choices?.options[0].action).toEqual({
      kind: "hangout.rsvp",
      hangoutId: "hangout:1",
      going: false,
    });
    expect(reply.choices?.placeholder).toBe("Pick the one you can't make");
  });

  it("keeps every typed door able to reproduce the circle it came from", async () => {
    // Someone in two circles who typed `circle:Sunday crew` and hit an
    // ambiguous title needs `circle:` back in the fallback — retype one without
    // it and you land on "which circle?". A door that cannot reproduce its own
    // resolution is a dead end.
    const reply = await run(
      "rsvp",
      { what: "board", going: true, circle: "sunday" },
      {
        getCircles: async () => [
          circle({ id: "circle:1", name: "Sunday crew" }),
          circle({ id: "circle:2", name: "Book club" }),
        ],
        getHangouts: async () => [
          hangout({ id: "hangout:1", title: "Board games" }),
          hangout({ id: "hangout:2", title: "Board games night" }),
        ],
      },
    );
    for (const o of reply.choices?.options ?? []) {
      expect(o.textFallback).toContain("circle:Sunday crew");
    }
    // And the board's buttons say the same thing, so the two agree.
    const board = await run(
      "list",
      { circle: "sunday" },
      {
        getCircles: async () => [
          circle({ id: "circle:1", name: "Sunday crew" }),
          circle({ id: "circle:2", name: "Book club" }),
        ],
        getHangouts: async () => [hangout()],
      },
    );
    for (const a of board.actions ?? []) {
      expect(a.textFallback).toContain("circle:Sunday crew");
    }
  });

  it("round-trips both answers through a platform id", () => {
    for (const going of [true, false]) {
      const action = {
        kind: "hangout.rsvp" as const,
        hangoutId: "hangout:01hqzz9k3m4n5p6q7r8s9t0v",
        going,
      };
      const id = encodeAction(action, DISCORD_LIMITS.actionIdChars);
      expect(decodeAction(id)).toEqual(action);
    }
  });

  it("refuses a truncated id rather than declining on somebody's behalf", () => {
    // An empty answer field would read as "not going" through a truthiness
    // test — the one failure this button must not have.
    expect(decodeAction("1|hangout.rsvp|hangout:1|")).toBeNull();
    expect(decodeAction("1|hangout.rsvp|hangout:1")).toBeNull();
    expect(decodeAction("1|hangout.rsvp||1")).toBeNull();
  });
});

describe("the cursor", () => {
  it("takes its tail whole and fits inline at a real key's length", () => {
    // Bare keys, no table prefix — see paging.ts. Asserted against both shapes
    // anyway, because taking the tail whole is the property that keeps this
    // right if an id ever does carry a colon.
    const key = "4m7p1zq8w2e5r9t3y6u0";
    expect(parseHangoutCursor(key)).toBe(key);
    expect(parseHangoutCursor(`circle:${key}`)).toBe(`circle:${key}`);
    expect(parseHangoutCursor("")).toBeNull();
    expect(cursorFor(key).length).toBeLessThanOrEqual(
      pageCursorBudget(CONSERVATIVE_LIMITS.actionIdChars),
    );
  });
});

describe("the text tier", () => {
  it("keeps both answers as lines somebody can type", async () => {
    const reply = await run(
      "list",
      {},
      {
        getCircles: async () => [circle()],
        getHangouts: async () => [hangout()],
      },
      TEXT_CAPS,
    );
    const folded = degrade(reply, TEXT_CAPS);
    expect(folded.actions).toBeUndefined();
    expect(folded.text).toContain("going:true");
    expect(folded.text).toContain("going:false");
  });
});
