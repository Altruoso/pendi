import { describe, expect, it } from "vitest";
import {
  AcceptMediaComparisonRequest,
  BindMediaComparisonRequest,
  ComparisonMemberKind,
  ComparisonMemberStatus,
  ComparisonRole,
  ComparisonScope,
  CreateMediaComparisonRequest,
  MediaCompanion,
  MediaCompanionsResponse,
  MediaComparison,
  MediaComparisonMember,
  MediaComparisonMemberProgress,
  MediaComparisonProgressResponse,
  TrackedMedia,
  UpdateMediaComparisonRequest,
  isComparisonParticipant,
  isComparisonWatcher,
} from "./index";

/**
 * Watching one title together, pinned at the shape level.
 *
 * This entity was written as a foundation three tracks fork from, and the four
 * claims it makes that nobody downstream can audit are all structural rather
 * than behavioural — which means nothing at all fails when one of them stops
 * being true. So they are asserted here:
 *
 *  1. **The consent enums are the tracker comparison's own objects**, not
 *     same-looking copies. The whole design rests on the two features being
 *     unable to drift on "what is a watcher"; a future edit that redeclares one
 *     locally would read identically and pass every other test in the repo.
 *  2. **No `.refine()` reached an entity schema.** AI.md's rule exists because a
 *     refinement makes `.omit()`/`.partial()` THROW at module evaluation — the
 *     API dies at import, and `tsc` sees nothing. Only calling them proves it.
 *  3. **The title's identity is unpatchable and unstated on the create door.**
 *     Two sources of truth for which title this is, or a steward able to swap
 *     it, are the two ways this entity can quietly betray somebody's consent.
 *  4. **Discovery carries no progress**, and `openToCompany` is absent-means-no
 *     on an entity that already has rows in production.
 */

// ── 1. The consent vocabulary is SHARED, not cloned ──────────────────────────

describe("the consent enums are the tracker comparison's own", () => {
  /**
   * Referential identity, deliberately, rather than comparing option lists. Two
   * enums with the same four strings would pass a value comparison and still be
   * the duplication AI.md's reuse rule forbids — the failure is not "the values
   * differ today", it is "there are now two places to change them".
   */
  it("uses the same schema objects on the comparison and its members", () => {
    expect(MediaComparison.shape.scope).toBe(ComparisonScope);
    expect(MediaComparisonMember.shape.status).toBe(ComparisonMemberStatus);
    expect(MediaComparisonMember.shape.role).toBe(ComparisonRole);
    expect(CreateMediaComparisonRequest.shape.scope).toBe(ComparisonScope);
  });

  it("routes kind through the same enum, defaulted for the wire", () => {
    // `.default()` wraps it, so identity is checked one layer in — the same
    // departure from AI.md's `.optional()` guidance the tracker comparison
    // makes, and for the same reason: an absent kind on the wire would render
    // every watcher as a participant on every client, silently.
    expect(MediaComparisonMember.shape.kind.unwrap()).toBe(
      ComparisonMemberKind,
    );
    expect(CreateMediaComparisonRequest.shape.inviteAs.unwrap()).toBe(
      ComparisonMemberKind,
    );
  });
});

describe("absent kind means participant, here too", () => {
  const legacyMember = {
    user: { id: "u1", name: "Sam Lee", email: "sam@example.com" },
    status: "accepted",
    role: "member",
    joinedAt: "2026-08-01T00:00:00.000Z",
    hasBound: true,
  } as const;

  it("fills in participant for a member payload with no kind", () => {
    const parsed = MediaComparisonMember.parse(legacyMember);
    expect(parsed.kind).toBe("participant");
    expect(Object.hasOwn(parsed, "kind")).toBe(true);
  });

  it("agrees with the shared predicates, which are the mandatory readers", () => {
    // `kind === "participant"` is FALSE for a stored row that never had the
    // column, which is why nothing anywhere may compare the field directly.
    expect(isComparisonParticipant(undefined)).toBe(true);
    expect(isComparisonWatcher(undefined)).toBe(false);
    expect(isComparisonParticipant("watcher")).toBe(false);
    expect(isComparisonWatcher("watcher")).toBe(true);
  });

  it("keeps an explicit watcher a watcher", () => {
    expect(
      MediaComparisonMember.parse({ ...legacyMember, kind: "watcher" }).kind,
    ).toBe("watcher");
  });
});

// ── 2. No refinement reached an entity schema ────────────────────────────────

/**
 * The failure this guards is invisible to `tsc` and fatal at boot: a
 * `.refine()` on any of these makes `.omit()`/`.partial()` throw while the
 * module is being EVALUATED, so the API does not start and no type checker
 * says a word. Every schema a DTO might be derived from is exercised.
 */
describe("every new schema survives .omit() and .partial()", () => {
  /** Structural rather than `z.ZodObject<…>`: the ten shapes have ten different
   *  generic parameters, and the union of their `.partial()` overloads is not
   *  callable. What is being exercised is that the CALL does not throw, which
   *  needs no more of the type than this. */
  type Derivable = {
    shape: Record<string, unknown>;
    // METHOD shorthand, not a property holding a function: method signatures
    // are bivariant, so each schema's own narrower mask type is assignable to
    // this one. Written as `omit: (mask: …) => …` it is not.
    partial(): unknown;
    omit(mask: Record<string, true>): unknown;
  };

  const schemas: Array<[string, Derivable]> = [
    ["MediaComparison", MediaComparison],
    ["MediaComparisonMember", MediaComparisonMember],
    ["MediaComparisonMemberProgress", MediaComparisonMemberProgress],
    ["MediaComparisonProgressResponse", MediaComparisonProgressResponse],
    ["MediaCompanion", MediaCompanion],
    ["MediaCompanionsResponse", MediaCompanionsResponse],
    ["CreateMediaComparisonRequest", CreateMediaComparisonRequest],
    ["UpdateMediaComparisonRequest", UpdateMediaComparisonRequest],
    ["BindMediaComparisonRequest", BindMediaComparisonRequest],
    ["AcceptMediaComparisonRequest", AcceptMediaComparisonRequest],
  ];

  it.each(schemas)("%s", (_name, schema) => {
    expect(() => schema.partial()).not.toThrow();
    // Every key, not just the first: a refinement throws on any mask, but a
    // future `.omit()` guard that special-cases one field would not.
    for (const key of Object.keys(schema.shape)) {
      expect(() => schema.omit({ [key]: true })).not.toThrow();
    }
  });
});

// ── 3. The title's identity ──────────────────────────────────────────────────

describe("the subject is derived, never restated", () => {
  /**
   * A create request carrying BOTH the row id and the identity has two sources
   * for one fact and no way to be right when they disagree. The row is the
   * authoritative one — it is what the caller is actually offering to share.
   */
  it("takes a mediaId and no title identity at all", () => {
    expect(Object.keys(CreateMediaComparisonRequest.shape).sort()).toEqual([
      "audienceId",
      "inviteAs",
      "mediaId",
      "scope",
    ]);
  });

  it("rejects a create with no mediaId — a comparison whose creator is not tracking the title does not exist", () => {
    expect(
      CreateMediaComparisonRequest.safeParse({
        scope: "friend",
        audienceId: "u2",
      }).success,
    ).toBe(false);
  });

  it("carries the identity on the comparison, as flat top-level scalars", () => {
    // Flat rather than nested because the storage index over
    // (provider, externalId) cannot be a composite whose second column is a
    // nested path — the shape and the index have to agree.
    for (const field of ["mediaKind", "provider", "externalId"]) {
      expect(field in MediaComparison.shape, field).toBe(true);
    }
  });

  it("names the medium `mediaKind`, so it cannot collide with a member's kind", () => {
    // Two different `kind`s a dot apart in one feature is how a service that
    // spreads a comparison row and a member row into one object turns an anime
    // into a watcher — both are strings, and no type checker sees it.
    expect("kind" in MediaComparison.shape).toBe(false);
    expect(MediaComparison.shape.mediaKind.parse("anime")).toBe("anime");
  });
});

// ── The two binding doors ────────────────────────────────────────────────────

describe("binding and accepting", () => {
  it("requires a mediaId to bind — there is deliberately no way to spell unbind", () => {
    expect(BindMediaComparisonRequest.safeParse({}).success).toBe(false);
    expect(BindMediaComparisonRequest.parse({ mediaId: "m1" }).mediaId).toBe(
      "m1",
    );
  });

  /**
   * The one field in the entity whose ABSENCE means something. An empty accept
   * is how somebody joins as a watcher; the service still refuses an empty body
   * from anyone invited as a PARTICIPANT, so nobody is turned into a watcher
   * because a request had no body.
   */
  it("accepts with no mediaId — that IS the watcher door", () => {
    const watcher = AcceptMediaComparisonRequest.parse({});
    expect(watcher.mediaId).toBeUndefined();
    expect("mediaId" in watcher).toBe(false);
    expect(AcceptMediaComparisonRequest.parse({ mediaId: "m1" }).mediaId).toBe(
      "m1",
    );
  });
});

// ── The progress shape ───────────────────────────────────────────────────────

describe("MediaComparisonMemberProgress — a position, not a series", () => {
  const bound = { userId: "u1", watched: 0 };

  it("constructs from the minimum a bound participant can have", () => {
    // Bound and having marked nothing is a REAL state that must appear: leaving
    // them out would read as having left the comparison.
    const parsed = MediaComparisonMemberProgress.parse(bound);
    expect(parsed.watched).toBe(0);
    expect(parsed.furthest).toBeUndefined();
    expect(parsed.total).toBeUndefined();
    expect(parsed.completedAt).toBeUndefined();
    expect(parsed.lastWatchedDay).toBeUndefined();
  });

  it("constructs a fully-populated entry", () => {
    const parsed = MediaComparisonMemberProgress.parse({
      userId: "u1",
      watched: 6,
      furthest: 11,
      total: 12,
      completedAt: "2026-08-10T09:00:00.000Z",
      lastWatchedDay: "2026-08-10",
    });
    // `watched` is the COUNT and `furthest` the highest marked, so the two
    // legitimately disagree — that gap is the sparse-set information the whole
    // pair exists to carry, and a test that used 6/6 would not notice a
    // refactor that collapsed them into one number.
    expect(parsed.watched).toBe(6);
    expect(parsed.furthest).toBe(11);
  });

  it("allows a furthest of 0, because episode 0 is a real episode", () => {
    // Absence is the "nothing marked" signal, NOT zero — so nothing here may
    // acquire a `.positive()`, which would make an ep 0 / prologue chapter
    // unrepresentable.
    expect(
      MediaComparisonMemberProgress.parse({ ...bound, furthest: 0 }).furthest,
    ).toBe(0);
  });

  it("refuses a total of 0 — absent is how an unknown run length is said", () => {
    expect(
      MediaComparisonMemberProgress.safeParse({ ...bound, total: 0 }).success,
    ).toBe(false);
  });

  it("refuses a negative watched count", () => {
    expect(
      MediaComparisonMemberProgress.safeParse({ ...bound, watched: -1 })
        .success,
    ).toBe(false);
  });

  /**
   * The precision decision, pinned. `activity_counter` buckets by the marking
   * user's own LOCAL DAY and keeps no clock time, so a datetime here would
   * invent precision the data does not have and imply a timezone it has no
   * opinion about.
   */
  it("takes a local DAY for lastWatchedDay, not a timestamp", () => {
    expect(
      MediaComparisonMemberProgress.parse({
        ...bound,
        lastWatchedDay: "2026-08-10",
      }).lastWatchedDay,
    ).toBe("2026-08-10");
    expect(
      MediaComparisonMemberProgress.safeParse({
        ...bound,
        lastWatchedDay: "2026-08-10T09:00:00.000Z",
      }).success,
    ).toBe(false);
  });

  /**
   * The ranking refusal, made executable.
   *
   * Every other rule in this entity has a guard; this one had only prose, in a
   * docblock a contributor adding `aheadBy` would be editing straight past. And
   * it is the rule most likely to be broken by somebody being helpful: the
   * subject is identical by construction, so a relative field is trivial to
   * compute here and impossible to compute in a tracker comparison, where mixed
   * units make the numbers unpairable. That is the whole reason none of the
   * tracker comparison's defences carry over.
   *
   * Two sweeps, because a name list only catches the spellings somebody thought
   * of. Every entry is a field that would render one member AGAINST another
   * rather than reporting where they are — which is the line: a position is a
   * fact about one person, a comparison of positions is a verdict about two.
   */
  it("carries no ranking or relative field, by any of their names", () => {
    for (const field of [
      "rank",
      "ranking",
      "place",
      "placement",
      "position",
      "standing",
      "score",
      "aheadBy",
      "behindBy",
      "isAhead",
      "isBehind",
      "lead",
      "gap",
      "delta",
      "percent",
      "percentage",
      "winner",
      "isFirst",
      "fastest",
      "streak",
    ]) {
      expect(
        field in MediaComparisonMemberProgress.shape,
        `MediaComparisonMemberProgress.${field} would rank people`,
      ).toBe(false);
    }
    // The unanticipated spellings the list above cannot cover. Anything whose
    // NAME is comparative is a verdict wearing a field's clothes.
    const comparative =
      /rank|place|standing|score|ahead|behind|lead|percent|winner|fastest|streak|versus|compared/i;
    const offenders = Object.keys(MediaComparisonMemberProgress.shape).filter(
      (k) => comparative.test(k),
    );
    expect(
      offenders,
      `these read as comparisons between members, not positions: ${offenders.join(", ")}`,
    ).toEqual([]);
  });

  it("keeps the episode LIST off the wire", () => {
    // Two scalars answer both real questions; exactly which episodes somebody
    // skipped or went back to is a read of their habits nobody asked for.
    expect("watchedEpisodes" in MediaComparisonMemberProgress.shape).toBe(
      false,
    );
  });

  it("has no window, because a position is not a series", () => {
    expect(Object.keys(MediaComparisonProgressResponse.shape).sort()).toEqual([
      "comparison",
      "progress",
    ]);
  });
});

// ── 4. Discovery, and the opt-in it rests on ─────────────────────────────────

describe("MediaCompanion — the step before any comparison exists", () => {
  /**
   * The refusal that makes discovery safe: where somebody has got to is what a
   * comparison is FOR, and a comparison is accepted before it is read. A
   * discovery answer that leaked a chapter number would hand out the whole
   * feature without anybody agreeing to it — so the guard is that NO progress
   * field can appear here, not merely that none does today.
   */
  it("carries a user and an optional existing comparison, and nothing else", () => {
    expect(Object.keys(MediaCompanion.shape).sort()).toEqual([
      "comparisonId",
      "user",
    ]);
  });

  it("carries no progress field, by any of their names", () => {
    for (const field of [
      "watched",
      "furthest",
      "total",
      "completedAt",
      "lastWatchedDay",
      "watchedEpisodes",
      "progress",
    ]) {
      expect(field in MediaCompanion.shape, `MediaCompanion.${field}`).toBe(
        false,
      );
    }
  });

  it("treats an empty answer as ordinary — it is the commonest one", () => {
    const parsed = MediaCompanionsResponse.parse({
      provider: "anilist",
      externalId: "1",
    });
    expect(parsed.companions).toEqual([]);
  });
});

describe("TrackedMedia.openToCompany — additive, and closed by default", () => {
  const existingRow = {
    id: "m1",
    kind: "anime",
    provider: "anilist",
    externalId: "1",
    title: "Frieren",
    addedAt: "2026-08-01T00:00:00.000Z",
  };

  /**
   * AI.md's additive rule, made executable. A `.default(false)` here would make
   * the field REQUIRED on the inferred output type and break every construction
   * site; `.optional()` keeps every row that predates the field parsing exactly
   * as it always did.
   */
  it("parses a row written before the field existed", () => {
    const parsed = TrackedMedia.parse(existingRow);
    expect(parsed.openToCompany).toBeUndefined();
    expect(Object.hasOwn(parsed, "openToCompany")).toBe(false);
  });

  it("keeps absent and false as the same answer, and both mean no", () => {
    // A privacy switch fails closed. Nothing back-fills this and nothing may
    // read a missing value as consent.
    const absent = TrackedMedia.parse(existingRow);
    const off = TrackedMedia.parse({ ...existingRow, openToCompany: false });
    const on = TrackedMedia.parse({ ...existingRow, openToCompany: true });
    expect(absent.openToCompany ?? false).toBe(false);
    expect(off.openToCompany).toBe(false);
    expect(on.openToCompany).toBe(true);
  });
});
