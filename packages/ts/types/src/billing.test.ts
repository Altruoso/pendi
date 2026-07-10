import { describe, expect, it } from "vitest";
import { isSourceActive, type SubStatus } from "./index.js";

// A fixed "now" so assertions don't drift with the wall clock.
const NOW = Date.parse("2026-07-04T00:00:00.000Z");
const future = "2026-07-10T00:00:00.000Z";
const past = "2026-07-01T00:00:00.000Z";

const src = (status: SubStatus, extra: Record<string, string> = {}) => ({
  status,
  ...extra,
});

describe("isSourceActive", () => {
  it("is false for a missing source", () => {
    expect(isSourceActive(undefined, NOW)).toBe(false);
    expect(isSourceActive(null, NOW)).toBe(false);
  });

  it("treats active/trialing with no expiry as active", () => {
    expect(isSourceActive(src("active"), NOW)).toBe(true);
    expect(isSourceActive(src("trialing"), NOW)).toBe(true);
  });

  it("gates active by expiry", () => {
    expect(isSourceActive(src("active", { expiresAt: future }), NOW)).toBe(
      true,
    );
    expect(isSourceActive(src("active", { expiresAt: past }), NOW)).toBe(false);
  });

  it("RETAINS access for a scheduled cancellation until the period ends", () => {
    // canceled = cancel scheduled; access kept until expiresAt.
    expect(isSourceActive(src("canceled", { expiresAt: future }), NOW)).toBe(
      true,
    );
    expect(isSourceActive(src("canceled", { expiresAt: past }), NOW)).toBe(
      false,
    );
  });

  it("retains grace until graceUntil (which overrides expiresAt)", () => {
    expect(isSourceActive(src("grace", { graceUntil: future }), NOW)).toBe(
      true,
    );
    expect(isSourceActive(src("grace", { graceUntil: past }), NOW)).toBe(false);
    // graceUntil takes precedence even if expiresAt already passed.
    expect(
      isSourceActive(
        src("grace", { graceUntil: future, expiresAt: past }),
        NOW,
      ),
    ).toBe(true);
  });

  it("immediately revokes on refund/dispute regardless of expiry", () => {
    expect(isSourceActive(src("refunded", { expiresAt: future }), NOW)).toBe(
      false,
    );
    expect(isSourceActive(src("disputed", { expiresAt: future }), NOW)).toBe(
      false,
    );
  });

  it("retains a paused (Android) source until the PAID period ends", () => {
    // The pause takes effect when the current billing period lapses — the
    // user paid through expiresAt, so access is kept until then.
    expect(isSourceActive(src("paused", { expiresAt: future }), NOW)).toBe(
      true,
    );
    expect(isSourceActive(src("paused", { expiresAt: past }), NOW)).toBe(
      false,
    );
    // graceUntil takes the usual precedence over expiresAt.
    expect(
      isSourceActive(
        src("paused", { graceUntil: future, expiresAt: past }),
        NOW,
      ),
    ).toBe(true);
  });

  it("fails CLOSED on a BOUNDLESS pause (no known end → no unexpiring grant)", () => {
    expect(isSourceActive(src("paused"), NOW)).toBe(false);
  });

  it("revokes an expired source", () => {
    expect(isSourceActive(src("expired"), NOW)).toBe(false);
  });
});
