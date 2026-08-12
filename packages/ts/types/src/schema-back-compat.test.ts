import { describe, expect, it } from "vitest";
import {
  IntegrationLink,
  IntegrationLinkRequestInfo,
  LiveFocusSession,
  LogTrackerRequest,
  RealtimeEvent,
} from "./index.js";

/**
 * The two promises a shared-vocabulary change makes to every branch that forks
 * from it: **nothing already on the wire stops parsing**, and **nothing new
 * blows up at import**. Both are cheap to assert and expensive to discover.
 *
 * The second is the one that hides. `.refine()` / `.check()` on an entity
 * schema makes `.omit()`, `.pick()` and `.partial()` THROW at MODULE
 * EVALUATION — so a refinement added here takes the API down the moment
 * anything derives a DTO from the shape, and `tsc` sees nothing wrong with it
 * (AI.md, "Beware refinements on entity schemas"). The new entities state their
 * invariants in prose and let their services assert them, and these tests are
 * what keeps that true after the next edit.
 */

describe("RealtimeEvent — the union stays additive", () => {
  /** Values a client or an API instance from before this change can emit. */
  const PRE_CHANGE: unknown[] = [
    { type: "ready" },
    { type: "circle.changed", circleId: "c1" },
    { type: "circle.removed", circleId: "c1" },
    { type: "invites.changed" },
    { type: "friends.changed" },
    { type: "meetups.changed" },
    {
      type: "message.created",
      conversationId: "dm:a:b",
      senderId: "u1",
      preview: "hey",
      createdAt: "2026-08-11T09:00:00.000Z",
    },
    { type: "message.updated", conversationId: "dm:a:b", messageId: "m1" },
    { type: "message.reaction", conversationId: "dm:a:b", messageId: "m1" },
    { type: "story.created", authorId: "u2" },
    { type: "availability.changed", userId: "u2" },
    { type: "project.changed", projectId: "p1" },
    { type: "project.step.changed", projectId: "p1", stepId: "s1" },
    { type: "subscription.changed" },
    { type: "comparison.changed", comparisonId: "k1" },
  ];

  it("still parses every variant that existed before", () => {
    for (const v of PRE_CHANGE) {
      const parsed = RealtimeEvent.safeParse(v);
      expect(parsed.success, `${JSON.stringify(v)} stopped parsing`).toBe(true);
    }
  });

  it("parses the two new payload-less variants", () => {
    expect(RealtimeEvent.parse({ type: "focus.changed" })).toEqual({
      type: "focus.changed",
    });
    expect(RealtimeEvent.parse({ type: "integrations.changed" })).toEqual({
      type: "integrations.changed",
    });
  });

  it("keeps the two comparison events apart, ids and all", () => {
    // They carry the same-shaped payload and mean different tables:
    // `comparison.changed`'s id addresses `tracker_comparison`,
    // `media.comparison.changed`'s addresses `media_comparison`. One event for
    // both would hand a client an id it cannot tell apart, and the refetch would
    // go to the wrong endpoint — silently, since a miss reads as "deleted".
    expect(
      RealtimeEvent.parse({
        type: "media.comparison.changed",
        comparisonId: "m1",
      }),
    ).toEqual({ type: "media.comparison.changed", comparisonId: "m1" });
    // Still two distinct members of the union, not one collapsed into the other.
    expect(
      RealtimeEvent.safeParse({ type: "media.comparison.changed" }).success,
    ).toBe(false);
    expect(
      RealtimeEvent.safeParse({ type: "comparison.changed" }).success,
    ).toBe(false);
  });

  it("still refuses a type nobody defined", () => {
    // The discriminant is the whole safety of an SSE stream: an unknown event
    // must be dropped by the client's `safeParse`, not waved through.
    expect(RealtimeEvent.safeParse({ type: "focus.tick" }).success).toBe(false);
  });
});

describe("the new entity schemas carry no refinement", () => {
  // Each call is the assertion: a refined schema THROWS here rather than
  // returning a schema, so reaching the expectation at all is the pass.
  it("LiveFocusSession survives omit / pick / partial", () => {
    expect(() => LiveFocusSession.omit({ version: true })).not.toThrow();
    expect(() => LiveFocusSession.pick({ phase: true })).not.toThrow();
    expect(() => LiveFocusSession.partial()).not.toThrow();
  });

  it("IntegrationLink survives omit / pick / partial", () => {
    expect(() => IntegrationLink.omit({ id: true })).not.toThrow();
    expect(() => IntegrationLink.pick({ platform: true })).not.toThrow();
    expect(() => IntegrationLink.partial()).not.toThrow();
  });

  it("IntegrationLinkRequestInfo survives omit / pick / partial", () => {
    expect(() =>
      IntegrationLinkRequestInfo.omit({ label: true }),
    ).not.toThrow();
    expect(() =>
      IntegrationLinkRequestInfo.pick({ platform: true }),
    ).not.toThrow();
    expect(() => IntegrationLinkRequestInfo.partial()).not.toThrow();
  });

  it("derives a usable request shape from LiveFocusSession", () => {
    // The realistic downstream use: a service builds the stored row from the
    // wire shape minus the fields it owns. If a refinement ever lands above,
    // this line is where the API stops booting.
    const Stored = LiveFocusSession.omit({ version: true, updatedAt: true });
    const parsed = Stored.parse({
      startedAt: "2026-08-11T09:00:00.000Z",
      workMin: 25,
      breakMin: 5,
      phase: "work",
      phaseStartedAt: "2026-08-11T09:00:00.000Z",
      phaseEndsAt: "2026-08-11T09:25:00.000Z",
    });
    expect(parsed.completedIntervals).toBe(0);
  });
});

describe("the new wire shapes say what absent means", () => {
  it("keeps IntegrationLink's optional keys ABSENT rather than null", () => {
    const link = IntegrationLink.parse({
      id: "l1",
      platform: "discord",
      platformUserId: "99",
      createdAt: "2026-08-11T09:00:00.000Z",
    });
    // Absent, not `null`: "no timezone captured" is a fallback chain, and a
    // null would have to be special-cased at every point in it.
    expect("timezone" in link).toBe(false);
    expect("label" in link).toBe(false);
    expect("lastUsedAt" in link).toBe(false);
  });

  it("keeps the approval peek to a platform and a label", () => {
    // The whole point of this shape is what it CANNOT carry: the page reads it
    // from a code that has been through nothing but a URL, and a URL gets
    // forwarded and logged.
    const info = IntegrationLinkRequestInfo.parse({
      platform: "discord",
      label: "sam",
      userId: "u1",
      platformUserId: "99",
    });
    expect(info).toEqual({ platform: "discord", label: "sam" });
    expect(
      "label" in IntegrationLinkRequestInfo.parse({ platform: "discord" }),
    ).toBe(false);
  });

  it("takes a signed tracker delta and rejects one nobody could tap", () => {
    expect(LogTrackerRequest.parse({ delta: -2 }).delta).toBe(-2);
    expect("date" in LogTrackerRequest.parse({ delta: 1 })).toBe(false);
    expect(LogTrackerRequest.safeParse({ delta: 10_001 }).success).toBe(false);
    expect(
      LogTrackerRequest.safeParse({ delta: Number.POSITIVE_INFINITY }).success,
    ).toBe(false);
  });
});
