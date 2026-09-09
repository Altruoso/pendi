import { describe, expect, it } from "vitest";
import {
  addDays,
  clientClock,
  clockAt,
  nowMinutes,
  offsetMinutesFor,
  resolveZone,
  today,
} from "./time";

describe("offsetMinutesFor", () => {
  it("matches getTimezoneOffset's sign convention — positive WEST of UTC", () => {
    // The exact table docs/BOT.md verified across hosts in two zones. Getting
    // the sign wrong here puts every 11pm tap on the wrong day.
    const winter = new Date("2026-01-15T12:00:00Z");
    expect(offsetMinutesFor("Asia/Kolkata", winter)).toBe(-330);
    expect(offsetMinutesFor("America/New_York", winter)).toBe(300);
    expect(offsetMinutesFor("Europe/London", winter)).toBe(0);
    expect(offsetMinutesFor("UTC", winter)).toBe(0);
    expect(offsetMinutesFor("Australia/Sydney", winter)).toBe(-660);
  });

  it("tracks daylight saving rather than assuming a fixed offset", () => {
    const summer = new Date("2026-07-15T12:00:00Z");
    // London gains an hour in summer; New York's offset shrinks by one.
    expect(offsetMinutesFor("Europe/London", summer)).toBe(-60);
    expect(offsetMinutesFor("America/New_York", summer)).toBe(240);
    expect(offsetMinutesFor("Australia/Sydney", summer)).toBe(-600);
    // India has no DST, so it must not move.
    expect(offsetMinutesFor("Asia/Kolkata", summer)).toBe(-330);
  });

  it("does not leak the host's own offset into the answer", () => {
    // Both sides are parsed with the same host offset, so it cancels. If it did
    // not, UTC would come back as the host's offset instead of zero.
    expect(offsetMinutesFor("UTC", new Date("2026-03-01T00:00:00Z"))).toBe(0);
    expect(offsetMinutesFor("UTC", new Date("2026-09-01T23:59:00Z"))).toBe(0);
  });
});

describe("today", () => {
  it("buckets a late-evening instant into the person's own day", () => {
    // 22:00 in New York on the 10th is already the 11th in UTC — the exact case
    // that makes a naive bot file a tap under tomorrow.
    const at = new Date("2026-08-11T02:00:00Z");
    expect(today("America/New_York", at)).toBe("2026-08-10");
    expect(today("UTC", at)).toBe("2026-08-11");
    expect(today("Asia/Kolkata", at)).toBe("2026-08-11");
  });

  it("crosses midnight in the right direction ahead of UTC", () => {
    // 23:45 UTC is already tomorrow in Sydney.
    const at = new Date("2026-08-11T23:45:00Z");
    expect(today("Australia/Sydney", at)).toBe("2026-08-12");
    expect(today("UTC", at)).toBe("2026-08-11");
  });

  it("falls back to UTC for a missing or unusable zone", () => {
    const at = new Date("2026-08-11T12:00:00Z");
    expect(today(undefined, at)).toBe("2026-08-11");
    // A bad stored value must not take a command down.
    expect(today("Not/AZone", at)).toBe("2026-08-11");
  });

  it("always answers in YYYY-MM-DD", () => {
    for (const zone of ["Asia/Kolkata", "America/New_York", "UTC"]) {
      expect(today(zone, new Date("2026-01-05T12:00:00Z"))).toMatch(
        /^\d{4}-\d{2}-\d{2}$/,
      );
    }
  });
});

describe("nowMinutes", () => {
  it("counts minutes since local midnight", () => {
    const at = new Date("2026-08-11T12:30:00Z");
    expect(nowMinutes("UTC", at)).toBe(12 * 60 + 30);
    // Kolkata is UTC+5:30 → 18:00 local.
    expect(nowMinutes("Asia/Kolkata", at)).toBe(18 * 60);
  });

  it("is undefined without a zone, rather than confidently wrong", () => {
    expect(nowMinutes(undefined, new Date())).toBeUndefined();
    expect(nowMinutes("Not/AZone", new Date())).toBeUndefined();
  });

  it("reads midnight as 0, not 1440", () => {
    expect(nowMinutes("UTC", new Date("2026-08-11T00:00:00Z"))).toBe(0);
  });
});

describe("clockAt", () => {
  it("renders an instant in the person's zone", () => {
    expect(clockAt("2026-08-11T09:00:00Z", "UTC")).toBe("09:00");
    expect(clockAt("2026-08-11T09:00:00Z", "Asia/Kolkata")).toBe("14:30");
  });

  it("returns empty for an unparseable instant rather than NaN:NaN", () => {
    expect(clockAt("not-a-date", "UTC")).toBe("");
  });
});

describe("clientClock", () => {
  it("reads the same instant as one wall clock in the person's zone", () => {
    expect(
      clientClock("Asia/Kolkata", new Date("2026-08-11T04:30:00Z")),
    ).toEqual({
      localTime: "2026-08-11 10:00",
      weekday: "Tuesday",
      timezone: "Asia/Kolkata",
    });
  });

  it("names the day the person is in, not the one the host is in", () => {
    // 23:30 UTC is already Wednesday in Auckland and still Tuesday afternoon in
    // Honolulu. No host is in both, so a clock read off the host cannot pass
    // this pair.
    const at = new Date("2026-08-11T23:30:00Z");
    expect(clientClock("Pacific/Auckland", at)).toEqual({
      localTime: "2026-08-12 11:30",
      weekday: "Wednesday",
      timezone: "Pacific/Auckland",
    });
    expect(clientClock("Pacific/Honolulu", at)).toEqual({
      localTime: "2026-08-11 13:30",
      weekday: "Tuesday",
      timezone: "Pacific/Honolulu",
    });
  });

  it("reads local midnight as 00:00 on the new day", () => {
    expect(
      clientClock("Asia/Kolkata", new Date("2026-08-11T18:30:00Z")),
    ).toEqual({
      localTime: "2026-08-12 00:00",
      weekday: "Wednesday",
      timezone: "Asia/Kolkata",
    });
  });

  it("is undefined without a usable zone, rather than confidently wrong", () => {
    const at = new Date("2026-08-11T23:30:00Z");
    expect(clientClock(undefined, at)).toBeUndefined();
    expect(clientClock("Not/AZone", at)).toBeUndefined();
  });
});

describe("resolveZone", () => {
  it("prefers the link's zone, then the profile's, then UTC", () => {
    expect(resolveZone("Asia/Kolkata", "Europe/London")).toEqual({
      timezone: "Asia/Kolkata",
      guessed: false,
    });
    expect(resolveZone(undefined, "Europe/London")).toEqual({
      timezone: "Europe/London",
      guessed: false,
    });
    // The fallback is flagged, so the person can be told once.
    expect(resolveZone(undefined, undefined)).toEqual({
      timezone: "UTC",
      guessed: true,
    });
  });
});

describe("addDays", () => {
  it("walks the calendar without a timezone shifting it", () => {
    expect(addDays("2026-08-11", 1)).toBe("2026-08-12");
    expect(addDays("2026-08-11", 0)).toBe("2026-08-11");
    expect(addDays("2026-08-31", 1)).toBe("2026-09-01");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    // A leap year still has a 29th.
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
  });

  it("is unaffected by a DST boundary", () => {
    // Pure calendar arithmetic: the day after the clocks change is still the
    // next date, not the same one twice.
    expect(addDays("2026-03-28", 1)).toBe("2026-03-29");
    expect(addDays("2026-10-24", 1)).toBe("2026-10-25");
  });
});
