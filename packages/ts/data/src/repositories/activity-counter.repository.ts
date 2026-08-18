import { BaseRepository } from "../base.repository";

/**
 * The generic per-day activity counter for systems that keep no queryable history
 * of their own (rhythm ticks, watched episodes, commitment/amenity marks). Keyed
 * by the composite id `activity_counter:[user, kind, ref, day]` — `kind` is the
 * `TrackerSystem`, `ref` the entity (`"-"` when inherently ref-less), `day` a LOCAL
 * `YYYY-MM-DD`. Written as a SIDE EFFECT of the native action (never an opt-in),
 * read by the tracker derivation. Mirrors {@link AiUsageRepository}'s UPSERT-add +
 * GROUP-BY-day idiom.
 */
export class ActivityCounterRepository extends BaseRepository {
  protected tableName = "activity_counter";

  /** Add `delta` to one (user, kind, ref, day) bucket. The single shared write.
   *  ADD-ONLY: delta is floored to a positive integer so the counter can never be
   *  decremented, whatever the caller passes (the tracker's load-bearing invariant).
   *  A non-positive delta is a no-op. */
  async record(
    userId: string,
    kind: string,
    ref: string,
    day: string,
    delta: number,
  ): Promise<void> {
    const inc = Math.max(0, Math.trunc(delta));
    if (inc <= 0) return;
    await this.db.query(
      `UPSERT type::record('activity_counter', [$u, $k, $r, $d])
         SET user = $u, kind = $k, ref = $r, day = $d,
             count = (count ?? 0) + $delta,
             updatedAt = $t;`,
      {
        u: userId,
        k: kind,
        r: ref,
        d: day,
        delta: inc,
        t: new Date().toISOString(),
      },
    );
  }

  /** Per-day series for a kind over [from, to]. When `ref` is given, scope to that
   *  entity; otherwise aggregate across all refs of the kind. Sparse; sorted in TS
   *  (never ORDER BY over an aggregate). */
  async seriesByRange(
    userId: string,
    kind: string,
    ref: string | undefined,
    from: string,
    to: string,
  ): Promise<Record<string, number>> {
    const refClause = ref ? "AND ref = $r" : "";
    const [rows] = await this.db.query<[Array<{ day?: string; c?: number }>]>(
      `SELECT day, math::sum(count) AS c FROM activity_counter
         WHERE user = $u AND kind = $k ${refClause} AND day >= $from AND day <= $to
         GROUP BY day;`,
      { u: userId, k: kind, r: ref, from, to },
    );
    const out: Record<string, number> = {};
    for (const row of rows ?? []) {
      if (typeof row.day === "string" && Number(row.c ?? 0) > 0) {
        out[row.day] = Number(row.c);
      }
    }
    return out;
  }

  /**
   * The most recent LOCAL DAY this (user, kind, ref) saw any activity, or
   * `undefined` when it has never been written.
   *
   * Fills `MediaComparisonMemberProgress.lastWatchedDay` (`@pendi/types`), and a
   * DAY is the finest truth there is to fill it with: this table buckets by the
   * acting user's own local day and keeps no clock time, so anything typed as a
   * timestamp downstream would be inventing precision.
   *
   * `ORDER BY day DESC LIMIT 1` rather than an aggregate — `day` is a
   * `YYYY-MM-DD` string, whose lexicographic order IS its chronological order,
   * and the sort runs straight down `activity_counter_key`'s
   * `(user, kind, ref, day)` prefix. The "sort in TS" rule the two series
   * readers above follow is about ordering an AGGREGATE; there is none here.
   *
   * **`undefined` is not "never did this".** A row marked before this capture
   * existed, or through a path that did not write it, leaves nothing behind —
   * which is why the wire field it feeds is optional and why nothing may render
   * its absence, or its age, as a lapse.
   */
  async lastDay(
    userId: string,
    kind: string,
    ref: string,
  ): Promise<string | undefined> {
    const [rows] = await this.db.query<[Array<{ day?: string }>]>(
      `SELECT day FROM activity_counter
         WHERE user = $u AND kind = $k AND ref = $r
         ORDER BY day DESC LIMIT 1;`,
      { u: userId, k: kind, r: ref },
    );
    const day = rows?.[0]?.day;
    return typeof day === "string" ? day : undefined;
  }

  /** BATCHED per-ref series for a kind over [from, to] — one round-trip instead of
   *  one query per ref (a "family"/"any anime" tracker folds many refs). With
   *  `refs` non-empty: `ref → day → count`, every requested ref present (empty when
   *  it had no activity), via `ref IN` + a single `GROUP BY ref, day`. With `refs`
   *  empty: the aggregate across ALL refs of the kind under the `""` key. Sorted in
   *  TS; the fold needs the per-ref split kept separate (never pre-summed). */
  async seriesByRefs(
    userId: string,
    kind: string,
    refs: string[],
    from: string,
    to: string,
  ): Promise<Record<string, Record<string, number>>> {
    if (refs.length === 0) {
      return {
        "": await this.seriesByRange(userId, kind, undefined, from, to),
      };
    }
    const [rows] = await this.db.query<
      [Array<{ ref?: string; day?: string; c?: number }>]
    >(
      `SELECT ref, day, math::sum(count) AS c FROM activity_counter
         WHERE user = $u AND kind = $k AND ref IN $refs
           AND day >= $from AND day <= $to
         GROUP BY ref, day;`,
      { u: userId, k: kind, refs, from, to },
    );
    const out: Record<string, Record<string, number>> = {};
    // Seed every requested ref so a fold sees a present-but-empty source (needed
    // for `distinct`/`any` to count it as inactive rather than dropping it).
    for (const ref of refs) out[ref] = {};
    for (const row of rows ?? []) {
      if (
        typeof row.ref === "string" &&
        typeof row.day === "string" &&
        Number(row.c ?? 0) > 0
      ) {
        (out[row.ref] ??= {})[row.day] = Number(row.c);
      }
    }
    return out;
  }
}
