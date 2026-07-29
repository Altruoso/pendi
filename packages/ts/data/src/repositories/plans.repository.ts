import {
  ScheduleVersion,
  DayOverride,
  PlanConflictDecision,
} from "@pendi/types";
import { BaseRepository } from "../base.repository";
import { bumpCalendarRevision } from "./calendar.repository";

/** Matches rows whose `user` is a plain id string OR a legacy record link. */
const USER_WHERE = `(user = $uid OR user = type::record('user', $uid))`;

/**
 * Tell the outbound calendar feed its content moved.
 *
 * These two tables ARE the feed — it is rendered from the resolved schedule plus
 * that range's overrides and nothing else — so a write here is the complete
 * definition of "the published calendar changed".
 *
 * It lives at the REPOSITORY layer, not in `PlansService`, because the service
 * is not the chokepoint: `profile.controller.ts` appends a base version on every
 * profile save, and the exam planner appends through a ports object — neither
 * goes anywhere near `PlansService` or `PlanChangeNotifier`. This is the one
 * place every writer, present and future, must pass through.
 *
 * Best-effort on purpose: a failed bump costs at most one cache TTL of feed
 * staleness, and must never fail the plan edit that triggered it.
 */
function bumped(
  db: Parameters<typeof bumpCalendarRevision>[0],
  userId: string,
) {
  // Fired, not awaited, by every caller: it already swallows its own rejection,
  // so nothing downstream needs it to finish, and awaiting would double the
  // round trips on the user's own response path — `remove` is the drag-a-block
  // and undo interaction, and `recreate` issues three of these in one request.
  return bumpCalendarRevision(db, userId).catch(() => {});
}

/**
 * Drop resolve-time provenance before a row is written.
 *
 * `origin` names a connected calendar, and it is stamped onto in-memory blocks
 * while a day is generated. Persisting it would pin a denormalized calendar name
 * into the user's data, where it outlives the source being renamed or deleted —
 * and neither `CalendarSourceRepository.remove` nor the purge list reaches
 * inside `schedule.blocks` or `override.patch` to clean it up.
 *
 * It also closes a smaller hole: `ScheduleUpdateRequest.blocks` and
 * `SaveOverrideRequest.patch` are client-supplied, so without this a client
 * could POST fabricated provenance ("this came from your Work calendar") and
 * have Pendi store and render it as fact.
 *
 * The type comments on `RecurringBlock.origin` / `OverridePatch.origin` state
 * this invariant; THIS is what enforces it.
 */
function stripOrigin<T extends { origin?: unknown }>(
  value: T,
): Omit<T, "origin"> {
  const { origin: _dropped, ...rest } = value;
  return rest;
}

/**
 * Uid prefix the engine stamps on a block seeded from a connected calendar.
 * Matched here rather than imported, because `@pendi/data` must not depend on
 * the scheduling engine to enforce one write-boundary rule.
 */
const EXTERNAL_UID_PREFIX = "extcal-";

/**
 * Drop imported blocks before a SCHEDULE VERSION is written.
 *
 * The whole "Pendi never moves what it does not own" invariant rests on an
 * imported block being `recurring: false` — that is what makes `isFixedBlock`
 * true, which is what makes `resolveDayConflicts` emit it verbatim instead of
 * treating it as movable. A `RecurringBlock` is materialised with
 * `recurring: true` by definition, so an `extcal-` uid reaching a stored
 * schedule version comes back out of the engine as a MOBILE block that the day
 * resolver may relocate, shrink, or drop entirely.
 *
 * `applyOverride` and `removeOverride` both special-case external uids; this is
 * the one write boundary that did not, and `ScheduleUpdateRequest.blocks` is
 * client-supplied. Stripped rather than rejected, for the same reason
 * {@link stripOrigin} strips: a stale or malformed payload should not be able to
 * break the invariant, and it should not 500 either.
 */
function withoutImported<T extends { uid?: string }>(blocks: T[]): T[] {
  return blocks.filter((b) => !b.uid?.startsWith(EXTERNAL_UID_PREFIX));
}

/** Append-only schedule versions (record id = the version's uuid). */
export class ScheduleRepository extends BaseRepository {
  protected tableName = "schedule";

  async listByUser(userId: string): Promise<ScheduleVersion[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT meta::id(id) AS id, priority, validFrom, validUntil, blocks, source, createdAt
         FROM schedule WHERE ${USER_WHERE}
         ORDER BY priority DESC, validFrom DESC, createdAt DESC;`,
      { uid: userId },
    );
    return (rows ?? [])
      .map((r) => ScheduleVersion.safeParse(this.plain(r)))
      .flatMap((p) => (p.success ? [p.data] : []));
  }

  async append(userId: string, version: ScheduleVersion): Promise<void> {
    const { id, ...rest } = version;
    await this.db.query(
      `CREATE type::record('schedule', $sid) CONTENT $data;`,
      {
        sid: id,
        data: {
          ...rest,
          blocks: withoutImported(rest.blocks).map((b) => stripOrigin(b)),
          user: userId,
        },
      },
    );
    void bumped(this.db, userId);
  }

  async clearByUser(userId: string): Promise<void> {
    await this.db.query(`DELETE schedule WHERE ${USER_WHERE};`, {
      uid: userId,
    });
    void bumped(this.db, userId);
  }
}

/** Per-day overrides; composite NATURAL record id [user, date, uid] → upserts. */
export class OverrideRepository extends BaseRepository {
  protected tableName = "override";

  async upsert(userId: string, override: DayOverride): Promise<void> {
    await this.db.query(
      `UPSERT type::record('override', [$uid, $date, $blockUid]) CONTENT $data;`,
      {
        uid: userId,
        date: override.date,
        blockUid: override.uid,
        data: {
          date: override.date,
          uid: override.uid,
          op: override.op,
          patch: override.patch ? stripOrigin(override.patch) : null,
          source: override.source,
          createdAt: override.createdAt,
          user: userId,
        },
      },
    );
    void bumped(this.db, userId);
  }

  async remove(userId: string, date: string, uid: string): Promise<void> {
    await this.db.query(
      `DELETE type::record('override', [$uid, $date, $blockUid]);`,
      { uid: userId, date, blockUid: uid },
    );
    void bumped(this.db, userId);
  }

  async clearFrom(userId: string, fromDate: string): Promise<void> {
    await this.db.query(
      `DELETE override WHERE ${USER_WHERE} AND date >= $from;`,
      { uid: userId, from: fromDate },
    );
    void bumped(this.db, userId);
  }

  byDate(userId: string, date: string): Promise<DayOverride[]> {
    return this.read(
      `SELECT date, uid, op, patch, source, createdAt FROM override
         WHERE ${USER_WHERE} AND date = $date;`,
      { uid: userId, date },
    );
  }

  byRange(userId: string, from: string, to: string): Promise<DayOverride[]> {
    return this.read(
      `SELECT date, uid, op, patch, source, createdAt FROM override
         WHERE ${USER_WHERE} AND date >= $from AND date <= $to;`,
      { uid: userId, from, to },
    );
  }

  private async read(
    sql: string,
    vars: Record<string, unknown>,
  ): Promise<DayOverride[]> {
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(sql, vars);
    return (rows ?? [])
      .map((r) =>
        DayOverride.safeParse({
          ...this.plain(r),
          id: `${r.date as string}:${r.uid as string}`,
        }),
      )
      .flatMap((p) => (p.success ? [p.data] : []));
  }
}

/**
 * The user's standing answers to plan clashes; composite NATURAL record id
 * [user, key] so recording the same decision twice upserts instead of
 * duplicating.
 *
 * These rows are PERMANENT and deliberately not date-scoped: a decision is a
 * statement about the pair of blocks, not about one morning, so a recurring
 * clash stops asking after the first answer. They also do NOT change any day —
 * "hide this one just for today" is an ordinary `exclude` override and lives
 * there, which keeps this table from becoming a second way to edit a plan.
 */
export class PlanConflictDecisionRepository extends BaseRepository {
  protected tableName = "plan_conflict_decision";

  /** Every decision this user has made. Unbounded in principle, tiny in
   *  practice — one row per clash they have ever answered — and the resolver
   *  needs the whole set to filter a day, so there is nothing to page. */
  async byUser(userId: string): Promise<PlanConflictDecision[]> {
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(
      `SELECT key, resolution, createdAt FROM plan_conflict_decision
         WHERE ${USER_WHERE};`,
      { uid: userId },
    );
    return (
      (rows ?? [])
        // No surrogate id is grafted on: `key` is the identity, and
        // `PlanConflictDecision.key` is `.min(1)`, so a row that somehow lost it
        // fails the parse and is dropped rather than parsing as a decision about
        // the empty conflict.
        .map((r) => PlanConflictDecision.safeParse(this.plain(r)))
        .flatMap((p) => (p.success ? [p.data] : []))
    );
  }

  async upsert(userId: string, decision: PlanConflictDecision): Promise<void> {
    await this.db.query(
      `UPSERT type::record('plan_conflict_decision', [$uid, $key]) CONTENT $data;`,
      {
        uid: userId,
        key: decision.key,
        data: {
          key: decision.key,
          resolution: decision.resolution,
          createdAt: decision.createdAt,
          user: userId,
        },
      },
    );
  }

  /** Undo a decision — the clash starts being surfaced again. */
  async remove(userId: string, key: string): Promise<void> {
    await this.db.query(
      `DELETE type::record('plan_conflict_decision', [$uid, $key]);`,
      { uid: userId, key },
    );
  }
}
