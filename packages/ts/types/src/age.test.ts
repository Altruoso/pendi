import { describe, expect, it } from "vitest";
import { CalendarDate } from "@internationalized/date";
import { computeAge, profileAge } from "./index.js";

describe("computeAge", () => {
  // A fixed "today" so the assertions don't drift with the wall clock.
  const on = new CalendarDate(2026, 6, 23);

  it("counts whole years around the birthday", () => {
    expect(computeAge("2000-06-23", on)).toBe(26); // birthday is today → counts
    expect(computeAge("2000-06-24", on)).toBe(25); // birthday tomorrow → not yet
    expect(computeAge("2000-06-22", on)).toBe(26); // birthday yesterday → counts
  });

  it("respects month boundaries", () => {
    expect(computeAge("2000-07-01", on)).toBe(25); // later month → not yet
    expect(computeAge("2000-05-31", on)).toBe(26); // earlier month → already had it
  });

  it("handles a leap-day birth", () => {
    expect(computeAge("2004-02-29", on)).toBe(22);
  });
});

describe("profileAge", () => {
  it("derives from dob (ignoring any stale stored age)", () => {
    const dob = "2000-06-23";
    expect(profileAge({ dob, age: 99 })).toBe(computeAge(dob));
    expect(profileAge({ dob, age: 99 })).not.toBe(99);
  });

  it("falls back to the stored age when there is no dob", () => {
    expect(profileAge({ age: 41 })).toBe(41);
  });
});
