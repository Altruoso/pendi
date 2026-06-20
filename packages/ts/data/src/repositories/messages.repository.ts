import { BaseRepository } from "../base.repository";

/**
 * A stored human/circle message. `conversation` is the DERIVED id
 * (`dm:<lo>:<hi>` or `circle:<id>`); `sender` is a plain userId. The AI
 * assistant never writes here — it stays in `chat_message`.
 */
export interface MessageRow {
  id: string;
  conversation: string;
  scope: "dm" | "circle";
  sender: string;
  text: string;
  /** Reply target, denormalized at send: parent record id + author name + preview. */
  replyToId?: string;
  replyToSender?: string;
  replyToText?: string;
  /** Client idempotency key — lets the optimistic bubble reconcile with the echo. */
  clientMsgId?: string;
  createdAt: string;
}

/** Messages use normal surreal record ids, indexed by (conversation, createdAt). */
export class MessageRepository extends BaseRepository {
  protected tableName = "message";

  async append(row: Omit<MessageRow, "id">): Promise<MessageRow> {
    // Drop undefined optional keys (clientMsgId, reply snapshot) so CONTENT
    // never stores null fields.
    const data = Object.fromEntries(
      Object.entries(row).filter(([, v]) => v !== undefined),
    ) as Omit<MessageRow, "id">;
    const created = await this.create(data);
    return created as unknown as MessageRow;
  }

  /**
   * Keyset page of a thread, oldest→newest. `before` is the ISO createdAt of the
   * oldest message already loaded (cursor for scroll-up pagination).
   */
  async historyPage(
    conversationId: string,
    before: string | undefined,
    limit = 30,
  ): Promise<{ rows: MessageRow[]; hasMore: boolean }> {
    const clause = before
      ? `conversation = $cid AND createdAt < $before`
      : `conversation = $cid`;
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM message WHERE ${clause}
        ORDER BY createdAt DESC LIMIT $limit;`,
      { cid: conversationId, limit, ...(before ? { before } : {}) },
    );
    const list = (rows ?? []).flatMap((r) => {
      const p = this.plain(r);
      return p ? [p as unknown as MessageRow] : [];
    });
    const hasMore = list.length === limit;
    return { rows: list.reverse(), hasMore };
  }

  /** A single message by its record id, or null. */
  async byId(id: string): Promise<MessageRow | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM type::record('message', $id);`,
      { id },
    );
    return (this.plain(rows?.[0]) as MessageRow | null) ?? null;
  }

  /** The most recent message in a conversation, or null. */
  async lastMessage(conversationId: string): Promise<MessageRow | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM message
        WHERE conversation = $cid ORDER BY createdAt DESC LIMIT 1;`,
      { cid: conversationId },
    );
    return (this.plain(rows?.[0]) as MessageRow | null) ?? null;
  }

  /** Count of messages after `since` not sent by `me` (the unread count). */
  async unreadCount(
    conversationId: string,
    since: string,
    me: string,
  ): Promise<number> {
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(
      `SELECT count() AS c FROM message
        WHERE conversation = $cid AND createdAt > $since AND sender != $me
        GROUP ALL;`,
      { cid: conversationId, since, me },
    );
    const c = rows?.[0]?.c;
    return typeof c === "number" ? c : 0;
  }

  async removeForConversation(conversationId: string): Promise<void> {
    await this.db.query(`DELETE message WHERE conversation = $cid;`, {
      cid: conversationId,
    });
  }

  async purgeBySender(userId: string): Promise<void> {
    await this.db.query(`DELETE message WHERE sender = $uid;`, { uid: userId });
  }
}

/**
 * Per-user, per-conversation read marker. Composite NATURAL id
 * `[userId, conversationId]` → idempotent upsert, point-read by id, no index.
 */
export class ConversationReadRepository extends BaseRepository {
  protected tableName = "conversation_read";

  async markRead(
    userId: string,
    conversationId: string,
    at: string,
  ): Promise<void> {
    await this.db.query(
      `UPSERT type::record('conversation_read', [$uid, $cid])
         CONTENT { user: $uid, conversation: $cid, lastReadAt: $at };`,
      { uid: userId, cid: conversationId, at },
    );
  }

  async removeForConversation(conversationId: string): Promise<void> {
    await this.db.query(`DELETE conversation_read WHERE conversation = $cid;`, {
      cid: conversationId,
    });
  }

  /** All of the user's read markers as { conversationId → lastReadAt }. */
  async getMany(userId: string): Promise<Map<string, string>> {
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(
      `SELECT conversation, lastReadAt FROM conversation_read WHERE user = $uid;`,
      { uid: userId },
    );
    const map = new Map<string, string>();
    for (const r of rows ?? []) {
      const conv = r?.conversation;
      const at = r?.lastReadAt;
      if (typeof conv === "string" && typeof at === "string") map.set(conv, at);
    }
    return map;
  }

  async purgeForUser(userId: string): Promise<void> {
    await this.db.query(`DELETE conversation_read WHERE user = $uid;`, {
      uid: userId,
    });
  }
}
