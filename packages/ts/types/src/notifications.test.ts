import { describe, expect, it } from "vitest";
import {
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
