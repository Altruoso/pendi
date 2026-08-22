import { describe, expect, it } from "vitest";
import {
  CHAT_NUDGE_EXCLUDED,
  isChatNudgeExcluded,
  NotificationCategory,
  NotificationPrefs,
  NotificationQuietHours,
  PushNotificationData,
  isQuietHoursExempt,
  isWithinQuietHours,
  minutesOfDay,
} from "./index.js";

describe("mediaReleases notification wiring", () => {
  it("is opt-IN: absent prefs must never enrol an existing user", () => {
    expect(NotificationCategory.options).toContain("mediaReleases");
    // A prefs row written before this category lacks the key, so the schema
    // default IS the retroactive-consent decision, and this one is a broadcast.
    expect(NotificationPrefs.parse({}).mediaReleases).toBe(false);
    expect(NotificationPrefs.parse({}).messages).toBe(true);
    expect(NotificationPrefs.parse({ mediaReleases: true }).mediaReleases).toBe(
      true,
    );
  });

  it("accepts the mediaRelease push kind with a collapseKey", () => {
    const parsed = PushNotificationData.parse({
      kind: "mediaRelease",
      collapseKey: "media-releases",
    });
    expect(parsed.kind).toBe("mediaRelease");
    expect(parsed.collapseKey).toBe("media-releases");
  });
});

describe("the chat-nudge channel switch", () => {
  it("is opt-IN: nobody is enrolled by having linked an account", () => {
    // A `.default(true)` would read an existing link — made so the PERSON could
    // ask the bot things — as consent to be spoken to first, and the only
    // opt-out short of this screen is disconnecting the account.
    expect(NotificationPrefs.parse({}).chatNudges).toBe(false);
    expect(NotificationPrefs.parse({ chatNudges: true }).chatNudges).toBe(true);
  });

  it("is a channel, not a category — and must never become one", () => {
    // `notifyUsers` suppresses on `prefs[category] === false`, so a pref key
    // that WAS a category name would silently start gating every transport.
    expect(NotificationCategory.options).not.toContain("chatNudges");
    expect(Object.keys(NotificationPrefs.shape)).toContain("chatNudges");
  });

  it("withholds billing, the one category with no switch of its own", () => {
    // `billing` has no `NotificationPrefs` key (a pre-charge notice is legally
    // required) AND is quiet-hours exempt, which on a channel whose only
    // opt-out is unlinking composes into a 3am charge DM nobody can turn off.
    expect(isChatNudgeExcluded("billing")).toBe(true);
    expect(NotificationPrefs.shape).not.toHaveProperty("billing");
  });

  it("withholds nothing else — the list is an argument, not a habit", () => {
    // An exact set: a category added here stops reaching a channel its owner
    // opted into, and silence is the one bug class that never reports itself.
    expect([...CHAT_NUDGE_EXCLUDED]).toEqual(["billing"]);
    for (const category of NotificationCategory.options) {
      if (category === "billing") continue;
      expect(isChatNudgeExcluded(category)).toBe(false);
    }
  });

  it("inverts QUIET_HOURS_EXEMPT's polarity, which is why it is named apart", () => {
    // Membership in that list means "send it anyway"; membership in this one
    // means "withhold it", and `billing` is in BOTH.
    expect(isQuietHoursExempt("billing")).toBe(true);
    expect(isChatNudgeExcluded("billing")).toBe(true);
    expect(isQuietHoursExempt("reminders")).toBe(true);
    expect(isChatNudgeExcluded("reminders")).toBe(false);
  });
});

describe("the comparison push kind", () => {
  /** Written out rather than derived from the schema: a list derived from the
   *  thing under test cannot catch it dropping a member. Anything already on a
   *  device or in an inbox row says one of these. */
  const KINDS_BEFORE_COMPARISON = [
    "message",
    "friendRequest",
    "friendAccepted",
    "circleInvite",
    "story",
    "project",
    "planTogether",
    "reminder",
    "planBlock",
    "dayBrief",
    "mediaRelease",
    "billing",
  ] as const;

  /** Separate, so the equality below stays an EXACT set rather than decaying
   *  into a superset check. */
  const KINDS_ADDED_SINCE = ["comparison", "rhythmNudge", "mediaComparison"];

  it("is additive only: every earlier kind survives, none was renamed", () => {
    // A superset check would pass a rename that also kept the old value; exact
    // equality against (old ∪ additions) admits only changes somebody named.
    expect(new Set(PushNotificationData.shape.kind.options)).toEqual(
      new Set([...KINDS_BEFORE_COMPARISON, ...KINDS_ADDED_SINCE]),
    );
    for (const kind of KINDS_BEFORE_COMPARISON) {
      expect(PushNotificationData.safeParse({ kind }).success).toBe(true);
    }
  });

  it("keeps `billing` last, with both comparison kinds beside their category", () => {
    // The enum's own comment claims this list runs in `NotificationCategory`'s
    // relative order with `billing` last in both; `comparison` and
    // `mediaComparison` share the `comparisons` category, so they sit together
    // immediately before it.
    const kinds = PushNotificationData.shape.kind.options;
    expect(kinds.at(-1)).toBe("billing");
    expect(kinds.at(-2)).toBe("mediaComparison");
    expect(kinds.at(-3)).toBe("comparison");
    expect(NotificationCategory.options.at(-1)).toBe("billing");
    expect(NotificationCategory.options.at(-2)).toBe("comparisons");
  });

  it("carries the comparison id in entityId, the field a tap routes on", () => {
    const parsed = PushNotificationData.parse({
      kind: "comparison",
      actorId: "u-2",
      entityId: "cmp-1",
      collapseKey: "comparison-invite-cmp-1",
    });
    expect(parsed.kind).toBe("comparison");
    // `/social/compare/cmp-1` is the route this id feeds.
    expect(parsed.entityId).toBe("cmp-1");
  });

  it("still parses the pre-change comparison push, which says planTogether", () => {
    // A shape live in inbox rows and on devices: a comparison invite riding
    // `planTogether` with the comparison id in `entityId`. It routes to
    // `/social`, since a comparison push carries no `circleId`.
    const stored = {
      kind: "planTogether",
      actorId: "u-2",
      entityId: "cmp-1",
      collapseKey: "comparison-invite-cmp-1",
    };
    const parsed = PushNotificationData.parse(stored);
    expect(parsed.kind).toBe("planTogether");
    expect(parsed.entityId).toBe("cmp-1");
    expect(parsed.circleId).toBeUndefined();
  });

  it("rejects an unknown kind — which is why no receiver may parse this", () => {
    // A CLOSED enum, so a client built before `comparison` existed would
    // hard-fail if it ran this parse — which is why no receive path may. Both
    // routers (`deepLinkForPush` in `@pendi/app-core`, `deepLinkPath` in the
    // web service worker) read an untyped string bag and fall through a
    // `default` branch instead.
    expect(PushNotificationData.safeParse({ kind: "comparison" }).success).toBe(
      true,
    );
    expect(
      PushNotificationData.safeParse({ kind: "someFutureKind" }).success,
    ).toBe(false);
  });
});

describe("the media-comparison push kind", () => {
  it("is its own kind, so an id is never read against the wrong table", () => {
    // `comparison`'s tap contract resolves `entityId` against
    // `tracker_comparison`, so a media comparison's id sent under that kind
    // would open the wrong record.
    expect(PushNotificationData.shape.kind.options).toContain(
      "mediaComparison",
    );
    const parsed = PushNotificationData.parse({
      kind: "mediaComparison",
      actorId: "u-2",
      entityId: "mcmp-1",
      collapseKey: "media-comparison-invite-mcmp-1",
    });
    expect(parsed.kind).toBe("mediaComparison");
    // `/social/watch/mcmp-1` is the route this id feeds.
    expect(parsed.entityId).toBe("mcmp-1");
  });

  it("still parses the id-less payload every earlier invitation sent", () => {
    // A shape live in inbox rows and on devices: a watching-together invitation
    // saying `comparison` with no `entityId` at all. The optional-id guard in
    // all three routers keeps it landing on `/social` rather than
    // `/social/compare/undefined`.
    const stored = { kind: "comparison", actorId: "u-2" };
    const parsed = PushNotificationData.parse(stored);
    expect(parsed.kind).toBe("comparison");
    expect(parsed.entityId).toBeUndefined();
  });
});

describe("the rhythms category", () => {
  it("is opt-IN: Pendi picks this moment, so nobody is enrolled by a deploy", () => {
    expect(NotificationCategory.options).toContain("rhythms");
    // A prefs row written before this category lacks the key, so the schema
    // default IS the retroactive-consent decision, and Pendi chooses this
    // moment entirely on its own.
    expect(NotificationPrefs.parse({}).rhythms).toBe(false);
    expect(NotificationPrefs.parse({ rhythms: true }).rhythms).toBe(true);
  });

  it("is not quiet-hours exempt — nothing here is worth waking somebody for", () => {
    expect(isQuietHoursExempt("rhythms")).toBe(false);
  });

  it("may reach a linked chat account, because it has a switch of its own", () => {
    // The exclusion rule is "a category with NO switch must not reach a channel
    // with no opt-out", and this one has a switch — opt-IN at that, so somebody
    // hearing it in a DM has said yes twice.
    expect(isChatNudgeExcluded("rhythms")).toBe(false);
    expect(NotificationPrefs.shape).toHaveProperty("rhythms");
  });

  it("accepts the rhythmNudge push kind, id or no id", () => {
    // No per-rhythm route exists on any client, so both shapes route to the
    // same place; a publisher should still send an id, the way `reminder` does,
    // so the tap can land one day.
    expect(PushNotificationData.parse({ kind: "rhythmNudge" }).kind).toBe(
      "rhythmNudge",
    );
    expect(
      PushNotificationData.parse({ kind: "rhythmNudge", entityId: "rhy-1" })
        .entityId,
    ).toBe("rhy-1");
  });
});

describe("quiet hours", () => {
  const at = (h: number, m = 0) => h * 60 + m;
  const window = (from: string, to: string, enabled = true) => ({
    enabled,
    from,
    to,
  });

  it("holds a window that wraps past midnight, the normal case", () => {
    const night = window("22:00", "07:00");
    expect(isWithinQuietHours(night, at(23))).toBe(true);
    expect(isWithinQuietHours(night, at(3))).toBe(true);
    expect(isWithinQuietHours(night, at(12))).toBe(false);
    expect(isWithinQuietHours(night, at(21, 59))).toBe(false);
  });

  it("treats the start as inclusive and the end as exclusive", () => {
    const night = window("22:00", "07:00");
    expect(isWithinQuietHours(night, at(22))).toBe(true);
    expect(isWithinQuietHours(night, at(7))).toBe(false);
  });

  it("handles a same-day window that does not wrap", () => {
    const nap = window("12:00", "14:00");
    expect(isWithinQuietHours(nap, at(13))).toBe(true);
    expect(isWithinQuietHours(nap, at(15))).toBe(false);
    expect(isWithinQuietHours(nap, at(11, 59))).toBe(false);
  });

  it("is never quiet while disabled, whatever the times say", () => {
    expect(isWithinQuietHours(window("22:00", "07:00", false), at(23))).toBe(
      false,
    );
  });

  it("treats equal ends as an EMPTY window, never as all day", () => {
    // Inferring "always quiet" instead would let one fat-finger on a snap wheel
    // silence every notification forever; the settings screen surfaces the
    // empty window as a correction instead.
    expect(isWithinQuietHours(window("22:00", "22:00"), at(22))).toBe(false);
    expect(isWithinQuietHours(window("22:00", "22:00"), at(3))).toBe(false);
  });

  it("fails OPEN on an unparseable window", () => {
    // Swallowing somebody's notifications is a worse failure than one arriving
    // during their evening.
    expect(
      isWithinQuietHours({ enabled: true, from: "nope", to: "07:00" }, at(23)),
    ).toBe(false);
  });

  it("parses times to minutes and rejects impossible clocks", () => {
    expect(minutesOfDay("00:00")).toBe(0);
    expect(minutesOfDay("23:59")).toBe(1439);
    expect(minutesOfDay("07:30")).toBe(450);
    expect(minutesOfDay("24:00")).toBeNull();
    expect(minutesOfDay("22:60")).toBeNull();
    expect(minutesOfDay("7:30")).toBeNull();
  });

  it("defaults to off, and rejects a malformed time at the schema", () => {
    expect(NotificationQuietHours.parse({})).toEqual({
      enabled: false,
      from: "22:00",
      to: "07:00",
    });
    expect(
      NotificationQuietHours.safeParse({ enabled: true, from: "25:00" })
        .success,
    ).toBe(false);
  });

  it("exempts the categories quiet hours must never silence", () => {
    // Billing is legally required; a reminder is the user's own words at the
    // instant they chose.
    expect(isQuietHoursExempt("billing")).toBe(true);
    expect(isQuietHoursExempt("reminders")).toBe(true);
    // A block nudge takes three deliberate acts (category, per-block switch,
    // chosen lead time), so an 05:00 departure was asked for three times.
    expect(isQuietHoursExempt("planBlocks")).toBe(true);
    expect(isQuietHoursExempt("messages")).toBe(false);
    expect(isQuietHoursExempt("mediaReleases")).toBe(false);
    // Anything Pendi or another person chooses the moment for stays quietable.
    expect(isQuietHoursExempt("dayBrief")).toBe(false);
    expect(isQuietHoursExempt("circleMessages")).toBe(false);
  });
});
