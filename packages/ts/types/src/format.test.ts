import { today } from "@internationalized/date";
import { describe, expect, it } from "vitest";
import {
  fmtClock,
  formatCalendarDate,
  formatClock,
  formatClockRange,
  formatDuration,
  relativeDayLabel,
  timeAgo,
} from "./format.js";

describe("fmtClock / formatClock", () => {
  it("formats 24h and 12h", () => {
    expect(fmtClock(9, 5, false)).toBe("09:05");
    expect(fmtClock(13, 30, true)).toBe("1:30 PM");
    expect(fmtClock(0, 0, true)).toBe("12:00 AM");
    expect(fmtClock(12, 0, true)).toBe("12:00 PM");
  });
  it("wraps out-of-range hours/minutes", () => {
    expect(fmtClock(25, 61, false)).toBe("01:01");
  });
  it("accepts minutes-since-midnight, strings and Dates", () => {
    expect(formatClock(9 * 60 + 5, false)).toBe("09:05");
    expect(formatClock("13:30:00", false)).toBe("13:30");
    expect(formatClock("13:30", true)).toBe("1:30 PM");
  });
  it("returns the raw string when unparseable", () => {
    expect(formatClock("not-a-time", false)).toBe("not-a-time");
  });
});

describe("formatClockRange", () => {
  it("collapses a period shared by both ends (12h)", () => {
    expect(formatClockRange(9 * 60, 10 * 60 + 30, true)).toBe(
      "9:00 → 10:30 AM",
    );
    expect(formatClockRange(13 * 60, 14 * 60 + 15, true)).toBe(
      "1:00 → 2:15 PM",
    );
  });
  it("keeps both periods across noon/midnight (12h)", () => {
    expect(formatClockRange(11 * 60, 13 * 60, true)).toBe("11:00 AM → 1:00 PM");
  });
  it("24h stays plain", () => {
    expect(formatClockRange(9 * 60, 10 * 60 + 30, false)).toBe("09:00 → 10:30");
  });
});

describe("formatDuration", () => {
  it("compact exact by default", () => {
    expect(formatDuration(90)).toBe("1h 30m");
    expect(formatDuration(120)).toBe("2h");
    expect(formatDuration(45)).toBe("45m");
    expect(formatDuration(0)).toBe("0m");
  });
  it("half-hour rounded, spaced (min only under a quarter hour)", () => {
    expect(formatDuration(90, { roundHalfHour: true })).toBe("1.5 h");
    expect(formatDuration(45, { roundHalfHour: true })).toBe("1 h");
    expect(formatDuration(120, { roundHalfHour: true })).toBe("2 h");
    expect(formatDuration(10, { roundHalfHour: true })).toBe("10 min");
  });
});

describe("relativeDayLabel", () => {
  const tz = "UTC";
  const t = today(tz);
  it("names today/yesterday/tomorrow", () => {
    expect(relativeDayLabel(t.toString(), { timeZone: tz })).toBe("Today");
    expect(
      relativeDayLabel(t.subtract({ days: 1 }).toString(), { timeZone: tz }),
    ).toBe("Yesterday");
    expect(
      relativeDayLabel(t.add({ days: 1 }).toString(), { timeZone: tz }),
    ).toBe("Tomorrow");
  });
  it("lowercases when asked", () => {
    expect(
      relativeDayLabel(t.toString(), { timeZone: tz, lowercase: true }),
    ).toBe("today");
  });
  it("falls back to an absolute date past ±1 day", () => {
    const far = relativeDayLabel(t.add({ days: 5 }).toString(), {
      timeZone: tz,
    });
    expect(far).not.toMatch(/today|yesterday|tomorrow/i);
    expect(far.length).toBeGreaterThan(0);
  });
  it("empty for missing/garbage input", () => {
    expect(relativeDayLabel(undefined)).toBe("");
    expect(relativeDayLabel("")).toBe("");
    expect(relativeDayLabel("not-a-date", { timeZone: tz })).toBe("");
  });
});

describe("formatCalendarDate", () => {
  it("formats a stored yyyy-mm-dd (month/day by default)", () => {
    expect(formatCalendarDate("2026-06-03", { locale: "en" })).toBe("Jun 3");
  });
  it("reads only the date portion of a datetime", () => {
    expect(formatCalendarDate("2026-06-03T23:00:00Z", { locale: "en" })).toBe(
      "Jun 3",
    );
  });
});

describe("timeAgo", () => {
  const now = Date.parse("2026-07-02T12:00:00Z");
  it("buckets minutes/hours/days", () => {
    expect(timeAgo("2026-07-02T11:30:00Z", now)).toBe("30m");
    expect(timeAgo("2026-07-02T09:00:00Z", now)).toBe("3h");
    expect(timeAgo("2026-06-30T12:00:00Z", now)).toBe("2d");
  });
  it("empty for missing input", () => {
    expect(timeAgo(undefined, now)).toBe("");
  });
});
