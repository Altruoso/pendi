// `/remind` — the echo, the refusals, and the button that outlived its message.
//
// The properties worth guarding here are the ones a person only finds out about
// by missing something: that the instant stored is the one the reply named, and
// that it was computed in THEIR zone rather than the host's.

import { describe, expect, it, vi } from "vitest";
import type { Reminder } from "@pendi/types";
import { dispatchAction } from "../actions";
import { decodeAction, encodeAction } from "../actions/codec";
import { DISCORD_LIMITS } from "../limits";
import { degrade } from "../replies";
import type { Reply } from "../replies";
import { fakeClient, fakeCtx, TEXT_CAPS } from "../testing/fakes";
import { dispatchCommand } from "./index";

function reminder(over: Partial<Reminder> = {}): Reminder {
  return {
    id: "reminder:1",
    message: "Call the dentist",
    dueAt: "2026-08-12T03:30:00.000Z",
    email: false,
    status: "pending",
    createdAt: "2026-08-11T00:00:00.000Z",
    ...over,
  } as Reminder;
}

function setReply(
  when: string,
  createReminder = vi.fn(async () => reminder()),
): Promise<Reply> {
  return dispatchCommand(
    fakeCtx({ api: fakeClient({ createReminder } as never) }),
    "remind",
    "set",
    { what: "Call the dentist", when },
  );
}

describe("/remind set", () => {
  it("stores the instant its reply names, in the person's zone", async () => {
    const createReminder = vi.fn(async () => reminder());
    const reply = await setReply("tomorrow 9am", createReminder);

    // The fixture person is in Kolkata at 10:00 on Tuesday 11 August. Nine the
    // next morning is 03:30 UTC — the host's own zone never enters into it.
    expect(createReminder).toHaveBeenCalledWith({
      message: "Call the dentist",
      dueAt: "2026-08-12T03:30:00.000Z",
      email: false,
    });
    // And the reply SAYS so, which is the whole reason a misparse is catchable.
    expect(reply.text).toContain("Wednesday 12 August at 09:00");
  });

  it("echoes the day it chose for a bare weekday", async () => {
    const reply = await setReply("friday");
    expect(reply.text).toContain("Friday 14 August at 09:00");
  });

  it("writes nothing when it could not read the time", async () => {
    const createReminder = vi.fn(async () => reminder());
    const reply = await setReply("sometime nextish", createReminder);
    expect(createReminder).not.toHaveBeenCalled();
    // Names the forms that work, rather than the one that didn't.
    expect(reply.text).toContain("tomorrow 9am");
  });

  it("tells the two interesting refusals apart", async () => {
    const gone = await setReply("2020-01-01");
    expect(gone.text).toContain("already gone");
    const ambiguous = await setReply("8/20");
    expect(ambiguous.text).toContain("slashes");
    // A shared "I didn't get that" would have made both of these invisible.
    expect(gone.text).not.toBe(ambiguous.text);
  });

  it("offers the undo where the mistake would be noticed", async () => {
    const reply = await setReply("tomorrow 9am");
    expect(reply.actions?.[0].action).toEqual({
      kind: "reminder.dismiss",
      reminderId: "reminder:1",
    });
  });
});

describe("a bare /remind", () => {
  it("names its branches instead of reciting a validator", async () => {
    // With `defaultSubcommand: "set"`, a bare invocation resolved a leaf that
    // needs two strings, failed the parse, and answered "Not quite — what
    // should be a string, and when should be a string" — zod's vocabulary,
    // which copy.ts's own header rules out. Every other default in the registry
    // points at a leaf whose arguments are all optional.
    const reply = await dispatchCommand(
      fakeCtx({ api: fakeClient({} as never) }),
      "remind",
      undefined,
      {},
    );
    expect(reply.text).toContain("/remind set");
    expect(reply.text).toContain("/remind list");
    expect(reply.text).toContain("/remind clear");
    expect(reply.text).not.toContain("should be a string");
  });
});

describe("/remind list", () => {
  it("puts what is already due at the top", async () => {
    const reply = await dispatchCommand(
      fakeCtx({
        api: fakeClient({
          getReminders: async () => [
            reminder({
              id: "reminder:2",
              message: "Later",
              dueAt: "2026-08-20T00:00:00.000Z",
            }),
            reminder({
              id: "reminder:1",
              message: "Sooner",
              dueAt: "2026-08-11T00:00:00.000Z",
            }),
          ],
        } as never),
      }),
      "remind",
      "list",
      {},
    );
    expect(reply.text.indexOf("Sooner")).toBeLessThan(
      reply.text.indexOf("Later"),
    );
  });

  it("prints each moment in the person's zone, not UTC", async () => {
    const reply = await dispatchCommand(
      fakeCtx({
        api: fakeClient({
          // 20:30 UTC is 02:00 the NEXT day in Kolkata. Printing the raw
          // instant would show the right moment as the wrong day.
          getReminders: async () => [
            reminder({ dueAt: "2026-08-12T20:30:00.000Z" }),
          ],
        } as never),
      }),
      "remind",
      "list",
      {},
    );
    expect(reply.text).toContain("Thursday 13 August at 02:00");
  });

  it("keeps every door at the text tier", async () => {
    const reply = await dispatchCommand(
      fakeCtx({
        caps: TEXT_CAPS,
        api: fakeClient({
          getReminders: async () => [reminder()],
        } as never),
      }),
      "remind",
      "list",
      {},
    );
    const folded = degrade(reply, TEXT_CAPS);
    expect(folded.actions).toBeUndefined();
    // The button became an instruction somebody can follow, not a description
    // of a control that isn't there.
    expect(folded.text).toContain("/remind clear Call the dentist");
  });
});

describe("the Clear button", () => {
  it("re-reads, so one cleared elsewhere is acknowledged rather than rewritten", async () => {
    const dismissReminder = vi.fn(async () => {});
    const reply = await dispatchAction(
      fakeCtx({
        api: fakeClient({
          // Gone from the list: dismissed on a phone since the card was drawn.
          getReminders: async () => [],
          dismissReminder,
        } as never),
      }),
      { kind: "reminder.dismiss", reminderId: "reminder:1" },
    );
    expect(dismissReminder).not.toHaveBeenCalled();
    expect(reply.text).toContain("already cleared");
  });

  it("clears the one it was drawn for", async () => {
    const dismissReminder = vi.fn(async () => {});
    const reply = await dispatchAction(
      fakeCtx({
        api: fakeClient({
          getReminders: async () => [reminder()],
          dismissReminder,
        } as never),
      }),
      { kind: "reminder.dismiss", reminderId: "reminder:1" },
    );
    expect(dismissReminder).toHaveBeenCalledWith("reminder:1");
    expect(reply.text).toContain("Call the dentist");
  });

  it("round-trips through a platform button id", async () => {
    const action = {
      kind: "reminder.dismiss" as const,
      reminderId: "reminder:01hqzz9k3m4n5p6q7r8s9t0v",
    };
    const id = encodeAction(action, DISCORD_LIMITS.actionIdChars);
    expect(decodeAction(id)).toEqual(action);
  });

  it("refuses an id with no reminder in it", () => {
    // A truncated id must not decode into something that acts on nothing.
    expect(decodeAction("1|reminder.dismiss|")).toBeNull();
  });
});
