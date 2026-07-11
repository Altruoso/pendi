import { describe, expect, it } from "vitest";
import {
  entitlementHasActivePaidSource,
  isSourceActive,
  type BillingProviderKind,
  type SubStatus,
} from "./index.js";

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
    expect(isSourceActive(src("paused", { expiresAt: past }), NOW)).toBe(false);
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

describe("entitlementHasActivePaidSource", () => {
  const dto = (
    source: BillingProviderKind | undefined,
    status: SubStatus | undefined,
    expiresAt?: string,
  ) => ({ source, status, expiresAt });

  it("is false for a missing view", () => {
    expect(entitlementHasActivePaidSource(undefined, NOW)).toBe(false);
    expect(entitlementHasActivePaidSource(null, NOW)).toBe(false);
  });

  it("is false without a PAID source (no source / comp)", () => {
    // A bare Free record and a comp (promo/reviewer) grant must never block a
    // real paid signup — comp is not a billing method.
    expect(entitlementHasActivePaidSource(dto(undefined, undefined), NOW)).toBe(
      false,
    );
    expect(entitlementHasActivePaidSource(dto("comp", "active"), NOW)).toBe(
      false,
    );
    expect(
      entitlementHasActivePaidSource(dto("comp", "active", future), NOW),
    ).toBe(false);
  });

  it("counts every live status of a paid source, for BOTH providers", () => {
    for (const source of ["dodo", "rc"] as const) {
      for (const status of [
        "trialing",
        "active",
        "grace",
        "canceled",
        "paused",
      ] as const) {
        expect(
          entitlementHasActivePaidSource(dto(source, status, future), NOW),
        ).toBe(true);
      }
    }
  });

  it("a scheduled cancellation still OWNS billing until the period lapses", () => {
    expect(
      entitlementHasActivePaidSource(dto("dodo", "canceled", future), NOW),
    ).toBe(true);
    expect(
      entitlementHasActivePaidSource(dto("dodo", "canceled", past), NOW),
    ).toBe(false);
  });

  it("paused counts as UNENDED even with a lapsed or absent expiry", () => {
    // The exclusivity gate fails the OPPOSITE way from isSourceActive: a pause
    // can resume billing, so a second method may not start meanwhile. The
    // server really produces this DTO state — getEntitlement surfaces a
    // past-period paused rc source (source 'rc', status 'paused', no
    // aiEntitled) precisely so this branch fires end-to-end.
    expect(entitlementHasActivePaidSource(dto("rc", "paused"), NOW)).toBe(true);
    expect(entitlementHasActivePaidSource(dto("rc", "paused", past), NOW)).toBe(
      true,
    );
  });

  it("gates live statuses by expiry, treating no known end as unended", () => {
    expect(entitlementHasActivePaidSource(dto("rc", "active", past), NOW)).toBe(
      false,
    );
    expect(entitlementHasActivePaidSource(dto("rc", "active"), NOW)).toBe(true);
    expect(entitlementHasActivePaidSource(dto("dodo", "trialing"), NOW)).toBe(
      true,
    );
  });

  it("is false once the source truly ENDED (expired / refunded / disputed)", () => {
    for (const status of ["expired", "refunded", "disputed"] as const) {
      expect(
        entitlementHasActivePaidSource(dto("dodo", status, future), NOW),
      ).toBe(false);
      expect(entitlementHasActivePaidSource(dto("rc", status), NOW)).toBe(
        false,
      );
    }
  });
});
