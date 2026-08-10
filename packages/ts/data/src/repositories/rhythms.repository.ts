import { Rhythm } from "@pendi/types";
import { BaseRepository } from "../base.repository";
import { ActivityCounterRepository } from "./activity-counter.repository";

const USER_WHERE = `(user = $uid OR user = type::record('user', $uid))`;

/**
 * Rhythms — the "pick it back up" tracker (docs/GOALS.md). Plain user-scoped
 * CRUD; the staleness ranking lives in `@pendi/engine`'s `rankRhythms`, shared
 * by the API and on-device mode. `track_rhythm` (chat) and the manual form both
 * land here, so the AI and form doors can't drift.
 */
/**
 * The rhythm fields an edit can REMOVE — the exact set `UpdateRhythmRequest`
 * makes nullable, re-declared rather than intersected for the reason
 * `TodoPatch` spells out. MERGE stores the null, `plain()` strips NULLs at
 * read, so a cleared field parses as absent again.
 *
 * `lastDoneAt: null` is un-logging, not a tick: {@link RhythmRepository.patch}
 * only captures for a `string`, so clearing the date never bumps the ambient
 * counter (and never un-bumps a day that really happened — the counter is a
 * record of what was done, not a mirror of this field).
 */
type RhythmClearable = "lastDoneAt" | "cadenceDays" | "notes";

export type RhythmPatch = Omit<Partial<Omit<Rhythm, "id">>, RhythmClearable> & {
  /** `null` = the user took it off; absent = they didn't touch it. */
  [K in RhythmClearable]?: Rhythm[K] | null;
};

export class RhythmRepository extends BaseRepository {
  protected tableName = "rhythm";

  /** Ambient capture: a rhythm "done" on `day` bumps the shared per-day counter
   *  (`activity_counter`), so a Tracker over this rhythm is filled automatically —
   *  no opt-in. Written HERE (the one write point both the form and chat `track_rhythm`
   *  doors share) so tracking can never drift from the tick. */
  private async captureDone(
    userId: string,
    rhythmId: string,
    day: string,
  ): Promise<void> {
    // ONE shared capture write (add-only, clamped) — the same door media/mark use,
    // so tracking can never drift from the tick.
    await new ActivityCounterRepository(this.handle).record(
      userId,
      "rhythm",
      rhythmId,
      day,
      1,
    );
  }

  async createFor(userId: string, rhythm: Omit<Rhythm, "id">): Promise<Rhythm> {
    const created = await this.create({ ...rhythm, user: userId });
    const parsed = Rhythm.parse(created);
    if (typeof rhythm.lastDoneAt === "string") {
      await this.captureDone(userId, parsed.id, rhythm.lastDoneAt);
    }
    return parsed;
  }

  async get(userId: string, id: string): Promise<Rhythm | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM rhythm WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      { tid: id, uid: userId },
    );
    const parsed = Rhythm.safeParse(this.plain(rows?.[0]));
    return parsed.success ? parsed.data : null;
  }

  async patch(
    userId: string,
    id: string,
    data: RhythmPatch,
  ): Promise<Rhythm | null> {
    // A metadata edit may carry lastDoneAt; capture only when it CHANGES to a new
    // day, so a rename (or a re-save of the same date) never double-counts. An
    // explicit repeatable "did it" goes through `tick`, not here.
    const ticking = typeof data.lastDoneAt === "string";
    const prior = ticking ? await this.get(userId, id) : null;
    await this.db.query(
      `UPDATE rhythm MERGE $__data WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      { __data: data, tid: id, uid: userId },
    );
    const updated = await this.get(userId, id);
    if (ticking && updated && data.lastDoneAt !== prior?.lastDoneAt) {
      await this.captureDone(userId, id, data.lastDoneAt as string);
    }
    return updated;
  }

  /** An explicit "I did it" tick: ALWAYS bump the per-day counter, so several
   *  doings in one day each count — unlike `patch`, which captures only a
   *  lastDoneAt *change* and so treats a same-day re-mark as a no-op. Also moves
   *  the staleness date to `day`. This is the dedicated door for the "Did it"
   *  button; metadata edits (rename, cadence, archive) stay on `patch` and never
   *  count. */
  async tick(userId: string, id: string, day: string): Promise<Rhythm | null> {
    // Confirm the rhythm exists and is this user's BEFORE writing (get is
    // owner-scoped), so a tick for a missing or someone else's rhythm writes and
    // captures nothing.
    const prior = await this.get(userId, id);
    if (!prior) return null;
    // The counter always lands on the ACTUAL day done; the staleness date only ever
    // ADVANCES — backfilling an older day still counts, but never rewinds "last done".
    const nextDone =
      !prior.lastDoneAt || day > prior.lastDoneAt ? day : prior.lastDoneAt;
    await this.db.query(
      `UPDATE rhythm SET lastDoneAt = $d, updatedAt = $t
         WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      { d: nextDone, t: new Date().toISOString(), tid: id, uid: userId },
    );
    await this.captureDone(userId, id, day);
    return this.get(userId, id);
  }

  async remove(userId: string, id: string): Promise<void> {
    await this.db.query(
      `DELETE rhythm WHERE meta::id(id) = $tid AND ${USER_WHERE};`,
      { tid: id, uid: userId },
    );
  }

  async listByUser(userId: string): Promise<Rhythm[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM rhythm WHERE ${USER_WHERE};`,
      { uid: userId },
    );
    return (rows ?? [])
      .map((r) => Rhythm.safeParse(this.plain(r)))
      .flatMap((p) => (p.success ? [p.data] : []));
  }
}
