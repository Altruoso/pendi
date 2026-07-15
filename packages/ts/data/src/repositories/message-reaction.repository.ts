import { BaseRepository } from "../base.repository";

/**
 * One reaction by one user on one message. The record id is the natural
 * composite `[message, user, value]`, so adding the same reaction twice is
 * idempotent (UPSERT) and removing is a direct delete — no read-modify-write.
 * `value` is the unicode glyph for `unicode`, or the `:shortcode:` for `custom`.
 */
export interface MessageReactionRow {
  id: string;
  message: string;
  conversation: string;
  user: string;
  kind: "unicode" | "custom";
  value: string;
  /** Stable S3 key of the custom emoji/sticker; re-signed to a url at read time
   *  (so a stored reaction never carries an expiring/forgeable url). */
  imageKey?: string;
  createdAt: string;
}

/** A grouped reaction. `imageKey` is resolved to `imageUrl` in the service. */
export interface ReactionSummaryRow {
  value: string;
  kind: "unicode" | "custom";
  count: number;
  me: boolean;
  imageKey?: string;
}

export class MessageReactionRepository extends BaseRepository {
  protected tableName = "message_reaction";

  /** Toggle a reaction on (idempotent on the `[message,user,value]` natural id). */
  async add(input: {
    message: string;
    conversation: string;
    user: string;
    kind: "unicode" | "custom";
    value: string;
    imageKey?: string;
    createdAt: string;
  }): Promise<void> {
    await this.db.query(
      `UPSERT type::record('message_reaction', [$m, $u, $v]) CONTENT $data;`,
      {
        m: input.message,
        u: input.user,
        v: input.value,
        data: {
          message: input.message,
          conversation: input.conversation,
          user: input.user,
          kind: input.kind,
          value: input.value,
          ...(input.imageKey ? { imageKey: input.imageKey } : {}),
          createdAt: input.createdAt,
        },
      },
    );
  }

  /** Remove the viewer's own reaction matching `value`. */
  async remove(message: string, user: string, value: string): Promise<void> {
    await this.db.query(
      `DELETE type::record('message_reaction', [$m, $u, $v]);`,
      { m: message, u: user, v: value },
    );
  }

  /**
   * Grouped reaction summaries per message for a page of messages, with the
   * viewer's own reactions flagged. Rows are fetched and grouped in TS (modest
   * per-page volume) to avoid SurrealDB GROUP-BY aggregation quirks.
   */
  async summaries(
    messageIds: string[],
    viewerId: string,
  ): Promise<Map<string, ReactionSummaryRow[]>> {
    const out = new Map<string, ReactionSummaryRow[]>();
    if (!messageIds.length) return out;
    // SurrealDB requires every ORDER BY field to be in the projection, so
    // `createdAt` is selected even though only the grouping uses ordering
    // (earliest reaction wins the shared imageKey).
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT message, kind, value, imageKey, user, createdAt FROM message_reaction
         WHERE message IN $ids ORDER BY createdAt ASC;`,
      { ids: messageIds },
    );
    // message -> "kind:value" -> summary
    const grouped = new Map<string, Map<string, ReactionSummaryRow>>();
    for (const r of rows ?? []) {
      const p = this.plain(r);
      if (!p) continue;
      const message = p.message as string;
      const value = p.value as string;
      const kind = (p.kind as "unicode" | "custom") ?? "unicode";
      if (typeof message !== "string" || typeof value !== "string") continue;
      const perMsg = grouped.get(message) ?? new Map();
      const key = `${kind}:${value}`;
      const existing = perMsg.get(key);
      const mine = p.user === viewerId;
      if (existing) {
        existing.count += 1;
        existing.me = existing.me || mine;
      } else {
        perMsg.set(key, {
          value,
          kind,
          count: 1,
          me: mine,
          ...(typeof p.imageKey === "string" ? { imageKey: p.imageKey } : {}),
        });
      }
      grouped.set(message, perMsg);
    }
    for (const [message, perMsg] of grouped) {
      out.set(message, [...perMsg.values()]);
    }
    return out;
  }

  /** Remove every reaction on a message (hard-delete / soft-delete cleanup). */
  async removeForMessage(message: string): Promise<void> {
    await this.db.query(`DELETE message_reaction WHERE message = $m;`, {
      m: message,
    });
  }

  /** Remove every reaction a user authored (account deletion). */
  async purgeForUser(userId: string): Promise<void> {
    await this.db.query(`DELETE message_reaction WHERE user = $uid;`, {
      uid: userId,
    });
  }

  /** Reactions the user GAVE within a UTC-ISO window — per-day tracker derivation. */
  async givenBetween(
    userId: string,
    fromTs: string,
    toTs: string,
  ): Promise<Array<{ createdAt: string }>> {
    const [rows] = await this.db.query<[Array<{ createdAt?: string }>]>(
      `SELECT createdAt FROM message_reaction
        WHERE user = $uid AND createdAt >= $from AND createdAt <= $to;`,
      { uid: userId, from: fromTs, to: toTs },
    );
    return (rows ?? [])
      .filter((r) => typeof r.createdAt === "string")
      .map((r) => ({ createdAt: String(r.createdAt) }));
  }
}
