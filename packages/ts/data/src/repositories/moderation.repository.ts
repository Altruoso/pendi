import { BaseRepository } from "../base.repository";

/** A directional block: `blocker` no longer interacts with `blocked`. */
export interface UserBlockRow {
  blocker: string;
  blocked: string;
  createdAt: string;
}

/** A user-submitted report awaiting / under moderation. */
export interface ContentReportRow {
  id: string;
  reporter: string;
  kind: "message" | "user" | "circle";
  targetId: string;
  /** Conversation id for message reports (gives moderators context). */
  conversation?: string;
  reason: string;
  note?: string;
  status: "open" | "reviewing" | "resolved" | "dismissed";
  createdAt: string;
  resolvedBy?: string;
  resolvedAt?: string;
  resolutionNote?: string;
}

/**
 * Blocks use the composite NATURAL id [blocker, blocked] so a block is
 * idempotent and directional. Enforcement checks BOTH directions (if either
 * party blocked the other, they can't interact).
 */
export class UserBlockRepository extends BaseRepository {
  protected tableName = "user_block";

  async block(blocker: string, blocked: string): Promise<void> {
    await this.db.query(
      `UPSERT type::record('user_block', [$a, $b]) CONTENT $data;`,
      {
        a: blocker,
        b: blocked,
        data: { blocker, blocked, createdAt: new Date().toISOString() },
      },
    );
  }

  async unblock(blocker: string, blocked: string): Promise<void> {
    await this.db.query(`DELETE type::record('user_block', [$a, $b]);`, {
      a: blocker,
      b: blocked,
    });
  }

  /** True if `a` blocked `b` or `b` blocked `a`. */
  async isBlockedEitherWay(a: string, b: string): Promise<boolean> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT id FROM user_block
         WHERE (blocker = $a AND blocked = $b) OR (blocker = $b AND blocked = $a)
         LIMIT 1;`,
      { a, b },
    );
    return (rows?.length ?? 0) > 0;
  }

  /** The users `blocker` has blocked (for the user's block list). */
  async listBlocked(blocker: string): Promise<UserBlockRow[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT blocker, blocked, createdAt FROM user_block
         WHERE blocker = $a ORDER BY createdAt DESC;`,
      { a: blocker },
    );
    return (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as UserBlockRow] : [];
    });
  }

  /** Userids `blocker` has blocked, as a plain set source. */
  async blockedIds(blocker: string): Promise<string[]> {
    return (await this.listBlocked(blocker)).map((r) => r.blocked);
  }

  /** Every userid blocked in EITHER direction relative to `userId` — for
   *  filtering people out of feeds where the block can run either way. */
  async blockedEitherWayIds(userId: string): Promise<string[]> {
    const [rows] = await this.db.query<
      [{ blocker?: unknown; blocked?: unknown }[]]
    >(
      `SELECT blocker, blocked FROM user_block WHERE blocker = $u OR blocked = $u;`,
      {
        u: userId,
      },
    );
    const out = new Set<string>();
    for (const r of rows ?? []) {
      if (typeof r?.blocker === "string" && r.blocker !== userId) {
        out.add(r.blocker);
      }
      if (typeof r?.blocked === "string" && r.blocked !== userId) {
        out.add(r.blocked);
      }
    }
    return [...out];
  }

  async purgeFor(userId: string): Promise<void> {
    await this.db.query(
      `DELETE user_block WHERE blocker = $uid OR blocked = $uid;`,
      { uid: userId },
    );
  }
}

/** Reports use normal surreal record ids. */
export class ContentReportRepository extends BaseRepository {
  protected tableName = "content_report";

  async createRow(
    row: Omit<ContentReportRow, "id" | "status" | "createdAt">,
  ): Promise<ContentReportRow> {
    const created = await this.create({
      ...row,
      status: "open",
      createdAt: new Date().toISOString(),
    });
    return created as unknown as ContentReportRow;
  }

  /** Dedupe: has this reporter already an OPEN report on this exact target? */
  async hasOpenFor(
    reporter: string,
    kind: string,
    targetId: string,
  ): Promise<boolean> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT id FROM content_report
         WHERE reporter = $r AND kind = $k AND targetId = $t
           AND status IN ['open', 'reviewing'] LIMIT 1;`,
      { r: reporter, k: kind, t: targetId },
    );
    return (rows?.length ?? 0) > 0;
  }

  async byId(id: string): Promise<ContentReportRow | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM type::record('content_report', $id);`,
      { id },
    );
    return (this.plain(rows?.[0]) as ContentReportRow | null) ?? null;
  }

  /** Paginated report queue, optionally filtered to one status and/or a
   *  free-text query over reason/notes/exact target id (admin). Message text
   *  is resolved post-query by the admin service, so it is NOT searchable
   *  here. */
  async listByStatus(
    status: string | undefined,
    page: number,
    pageSize: number,
    q?: string,
  ): Promise<{ rows: ContentReportRow[]; total: number }> {
    const clauses: string[] = [];
    if (status) clauses.push(`status = $status`);
    if (q) {
      clauses.push(
        `(string::contains(string::lowercase(reason ?? ''), $q)
           OR string::contains(string::lowercase(note ?? ''), $q)
           OR string::contains(string::lowercase(resolutionNote ?? ''), $q)
           OR targetId = $qraw)`,
      );
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : ``;
    const vars = { status, q: q?.trim().toLowerCase(), qraw: q?.trim() };
    const [list] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM content_report ${where}
         ORDER BY createdAt DESC LIMIT $limit START $start;`,
      { ...vars, limit: pageSize, start: Math.max(0, (page - 1) * pageSize) },
    );
    const [cnt] = await this.db.query<[{ total?: number }[]]>(
      `SELECT count() AS total FROM content_report ${where} GROUP ALL;`,
      vars,
    );
    const rows = (list ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as ContentReportRow] : [];
    });
    return { rows, total: cnt?.[0]?.total ?? 0 };
  }

  /** Move a report through its lifecycle (admin). */
  async setStatus(
    id: string,
    status: ContentReportRow["status"],
    resolvedBy: string,
    note?: string,
  ): Promise<void> {
    await this.db.query(
      `UPDATE type::record('content_report', $id) MERGE $data;`,
      {
        id,
        data: {
          status,
          resolvedBy,
          resolvedAt: new Date().toISOString(),
          ...(note ? { resolutionNote: note } : {}),
        },
      },
    );
  }

  async purgeForReporter(userId: string): Promise<void> {
    await this.db.query(`DELETE content_report WHERE reporter = $uid;`, {
      uid: userId,
    });
  }
}
