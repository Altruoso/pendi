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
    // A prefs row written before this category existed lacks the key, so the
    // schema default IS the retroactive-consent decision. It must be false:
    // unlike the person-to-person categories, this is a content broadcast.
    expect(NotificationPrefs.parse({}).mediaReleases).toBe(false);
    // The person-to-person categories keep their default-on behaviour.
    expect(NotificationPrefs.parse({}).messages).toBe(true);
    // Opting in is an explicit, stored choice.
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
    // Every link that existed before this key was connected so the PERSON could
    // ask the bot things. A `.default(true)` would have read those as consent to
    // be spoken to FIRST, and the only opt-out such a person has short of
    // finding this screen is disconnecting the account they wanted for
    // something else.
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
    // The argument in full: `billing` has no `NotificationPrefs` key (a
    // pre-charge notice is legally required) AND is quiet-hours exempt. On a
    // channel whose only opt-out is unlinking, that composes into a charge DM
    // at 3am that nobody can turn off. It still reaches email, the inbox and
    // every device, which is all "required" ever asked for.
    expect(isChatNudgeExcluded("billing")).toBe(true);
    expect(NotificationPrefs.shape).not.toHaveProperty("billing");
  });

  it("withholds nothing else — the list is an argument, not a habit", () => {
    // Pinned as an exact set: a category quietly added here would stop reaching
    // a channel its owner opted into, and silence is the one bug class that
    // never reports itself.
    expect([...CHAT_NUDGE_EXCLUDED]).toEqual(["billing"]);
    for (const category of NotificationCategory.options) {
      if (category === "billing") continue;
      expect(isChatNudgeExcluded(category)).toBe(false);
    }
  });

  it("inverts QUIET_HOURS_EXEMPT's polarity, which is why it is named apart", () => {
    // Membership in that list means "send it anyway"; membership in this one
    // means "withhold it". `billing` is in BOTH, and reading either as the other
    // sends a notice somewhere it was never allowed to go.
    expect(isQuietHoursExempt("billing")).toBe(true);
    expect(isChatNudgeExcluded("billing")).toBe(true);
    expect(isQuietHoursExempt("reminders")).toBe(true);
    expect(isChatNudgeExcluded("reminders")).toBe(false);
  });
});

describe("the comparison push kind", () => {
  /**
   * Every kind that existed before `comparison` was added, written out rather
   * than derived from the schema — a list derived from the thing under test
   * cannot catch the thing under test dropping a member. Anything already on a
   * device, in an inbox row, or mid-flight through a transport says one of
   * these, so all of them must keep parsing forever.
   */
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

  /**
   * Every kind added since, in the order they landed. Kept as a separate list
   * so the equality below stays an EXACT set rather than decaying into a
   * superset check: each entry here is a change somebody had to write down.
   */
  const KINDS_ADDED_SINCE = ["comparison", "rhythmNudge", "mediaComparison"];

  it("is additive only: every earlier kind survives, none was renamed", () => {
    // The strong form of "additive only". A superset check alone would pass a
    // rename that also kept the old value; an exact set equality against
    // (old ∪ additions) admits only changes that were named.
    expect(new Set(PushNotificationData.shape.kind.options)).toEqual(
      new Set([...KINDS_BEFORE_COMPARISON, ...KINDS_ADDED_SINCE]),
    );
    for (const kind of KINDS_BEFORE_COMPARISON) {
      expect(PushNotificationData.safeParse({ kind }).success).toBe(true);
    }
  });

  it("keeps `billing` last, with both comparison kinds beside their category", () => {
    // The enum's own comment claims this list runs in NotificationCategory's
    // relative order with `billing` last in both. Pin the half a careless
    // append would break, in both lists. `comparison` and `mediaComparison`
    // share the `comparisons` category, so they sit together and immediately
    // before `billing`.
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
    // `/social/compare/cmp-1` — the id a router needs is present and unrenamed.
    expect(parsed.entityId).toBe("cmp-1");
  });

  it("still parses the pre-change comparison push, which says planTogether", () => {
    // BACK-COMPAT, OLD PAYLOAD → NEW SCHEMA. Comparison invites shipped riding
    // `planTogether` with the comparison id in `entityId`. Those payloads are
    // sitting in inbox rows and on devices right now; they must keep parsing,
    // and they still route the way they did before (to `/social`, since a
    // comparison push carries no `circleId`) rather than becoming a dead tap.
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
    // BACK-COMPAT, NEW PAYLOAD → OLD CLIENT. This schema is a CLOSED enum, so a
    // client built before `comparison` existed would hard-fail on it if it ran
    // this parse. It does not: both routers (`deepLinkForPush` in
    // `@pendi/app-core`, `deepLinkPath` in the web service worker) read an
    // untyped string bag and fall through a `default` branch, so an unknown
    // kind degrades to "no deep link" / "home" instead of throwing. This test
    // pins the hazard that rule exists for: if a receive path ever starts
    // parsing `PushNotificationData`, every future kind becomes a crash on
    // every client that predates it.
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
    // The whole reason this value exists. `comparison`'s written tap contract
    // resolves `entityId` against `tracker_comparison`; a media comparison's id
    // sent under it would open the wrong record, which is why those invitations
    // shipped with the id WITHHELD until now.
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
    // `/social/watch/mcmp-1` — the id a router needs, under a kind that names
    // the table it belongs to.
    expect(parsed.entityId).toBe("mcmp-1");
  });

  it("still parses the id-less payload every earlier invitation sent", () => {
    // BACK-COMPAT, OLD PAYLOAD → NEW SCHEMA. Watching-together invitations are
    // sitting in inbox rows and on devices right now saying `comparison` with no
    // `entityId` at all. They must keep parsing, and they must keep landing on
    // `/social` rather than becoming `/social/compare/undefined` — which is what
    // the optional-id guard in all three routers is for.
    const stored = { kind: "comparison", actorId: "u-2" };
    const parsed = PushNotificationData.parse(stored);
    expect(parsed.kind).toBe("comparison");
    expect(parsed.entityId).toBeUndefined();
  });
});

describe("the rhythms category", () => {
  it("is opt-IN: Pendi picks this moment, so nobody is enrolled by a deploy", () => {
    expect(NotificationCategory.options).toContain("rhythms");
    // A prefs row written before this category existed lacks the key, so the
    // schema default IS the retroactive-consent decision. Pendi chooses when a
    // rhythm nudge fires, entirely on its own, so it must be false.
    expect(NotificationPrefs.parse({}).rhythms).toBe(false);
    expect(NotificationPrefs.parse({ rhythms: true }).rhythms).toBe(true);
  });

  it("is not quiet-hours exempt — nothing here is worth waking somebody for", () => {
    // The exempt list is three arguments, and none of them reaches this. The
    // user did not pick the instant (that is `reminders`), and there is no
    // per-row flag making each nudge its own act of consent (that is
    // `planBlocks`). A lapsed practice can wait until morning.
    expect(isQuietHoursExempt("rhythms")).toBe(false);
  });

  it("may reach a linked chat account, because it has a switch of its own", () => {
    // The exclusion rule is "a category with NO switch must not reach a channel
    // with no opt-out". This one has a switch, and it is opt-IN besides — so
    // somebody hearing it in a DM has said yes twice, once to `chatNudges` and
    // once here. Withholding it would silence the channel a gentle "pick it back
    // up" reads best on.
    expect(isChatNudgeExcluded("rhythms")).toBe(false);
    expect(NotificationPrefs.shape).toHaveProperty("rhythms");
  });

  it("accepts the rhythmNudge push kind, id or no id", () => {
    // The kind interpolates no id (no per-rhythm route exists on any client), so
    // both shapes are valid and both route to the same place. A publisher SHOULD
    // still send one, the way `reminder` does, so the tap can land one day.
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
    // 22:00 sharp is already quiet; 07:00 sharp is already morning. Without
    // this the window is a minute off at both ends, every night.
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
    // The settings screen surfaces this as a warm correction rather than
    // silently doing nothing, because the switch still reads "on". Inferring
    // "always quiet" instead would let one fat-finger on a snap wheel silence
    // every notification forever, which is what the device switch is for.
    expect(isWithinQuietHours(window("22:00", "22:00"), at(22))).toBe(false);
    expect(isWithinQuietHours(window("22:00", "22:00"), at(3))).toBe(false);
  });

  it("fails OPEN on an unparseable window", () => {
    // Swallowing someone's notifications is a far worse failure than one
    // arriving during their evening.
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
    // instant they chose, so holding it is the app overruling them.
    expect(isQuietHoursExempt("billing")).toBe(true);
    expect(isQuietHoursExempt("reminders")).toBe(true);
    // A block nudge takes three deliberate acts (category, per-block switch,
    // chosen lead time), so an 05:00 departure was asked for three times.
    expect(isQuietHoursExempt("planBlocks")).toBe(true);
    expect(isQuietHoursExempt("messages")).toBe(false);
    expect(isQuietHoursExempt("mediaReleases")).toBe(false);
    // The exemption list is a consent argument, not a convenience: anything
    // Pendi or another person chooses the moment for stays quietable.
    expect(isQuietHoursExempt("dayBrief")).toBe(false);
    expect(isQuietHoursExempt("circleMessages")).toBe(false);
  });
});
