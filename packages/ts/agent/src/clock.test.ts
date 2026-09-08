import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { localDay } from "./clock";
import type { ToolCtx } from "./ports";

/**
 * Every link of the chain, and the one that a sign error would silently move a
 * whole day: `HealthSnapshot.tzOffsetMin` is positive EAST of UTC, the opposite
 * of `Date#getTimezoneOffset`.
 *
 * The pinned instant is 2026-08-10 22:30 UTC — late enough that anywhere east
 * of +02:00 is already on the 11th, so a zone that is merely ignored reads as a
 * different day rather than passing by luck.
 */
const NOW = Date.UTC(2026, 7, 10, 22, 30);

const ctx = (over: {
  clock?: Partial<ToolCtx["clock"]>;
  timezone?: string;
  tzOffsetMin?: number;
}): ToolCtx =>
  ({
    userId: "u1",
    profile: { location: { label: "home", timezone: over.timezone } },
    ...(over.clock ? { clock: over.clock } : {}),
    ...(over.tzOffsetMin === undefined
      ? {}
      : { health: { tzOffsetMin: over.tzOffsetMin } }),
  }) as unknown as ToolCtx;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe("localDay", () => {
  it("takes the caller's own wall clock first", () => {
    expect(
      localDay(
        ctx({
          clock: {
            localTime: "2026-08-11 04:00",
            weekday: "Tuesday",
            timezone: "Asia/Kolkata",
          },
          timezone: "America/Los_Angeles",
          tzOffsetMin: -420,
        }),
      ),
    ).toBe("2026-08-11");
  });

  it("falls to the caller's zone when its localTime is unparseable", () => {
    expect(
      localDay(
        ctx({
          clock: {
            localTime: "right now",
            weekday: "Tuesday",
            timezone: "Asia/Kolkata",
          },
          timezone: "America/Los_Angeles",
        }),
      ),
    ).toBe("2026-08-11");
  });

  it("falls to the profile's zone when there is no clock", () => {
    expect(localDay(ctx({ timezone: "America/Los_Angeles" }))).toBe(
      "2026-08-10",
    );
    expect(localDay(ctx({ timezone: "Asia/Kolkata" }))).toBe("2026-08-11");
  });

  it("skips a zone id nothing recognises instead of reading it as UTC", () => {
    expect(
      localDay(
        ctx({
          clock: {
            localTime: "",
            weekday: "Tuesday",
            timezone: "Mars/Olympus_Mons",
          },
          timezone: "Asia/Kolkata",
        }),
      ),
    ).toBe("2026-08-11");
  });

  it("reads tzOffsetMin as minutes EAST of UTC", () => {
    expect(localDay(ctx({ tzOffsetMin: 330 }))).toBe("2026-08-11");
    expect(localDay(ctx({ tzOffsetMin: -420 }))).toBe("2026-08-10");
  });

  it("uses tzOffsetMin only when no zone is known", () => {
    expect(
      localDay(ctx({ timezone: "America/Los_Angeles", tzOffsetMin: 330 })),
    ).toBe("2026-08-10");
  });

  it("falls back to the process zone when the context knows nothing", () => {
    const day = localDay(ctx({}));
    expect(day).toBe(new Intl.DateTimeFormat("en-CA").format(new Date(NOW)));
  });
});
