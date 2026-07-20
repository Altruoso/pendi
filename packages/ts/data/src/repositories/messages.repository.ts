import { BaseRepository } from "../base.repository";

/**
 * A media attachment stored on a message row. Provider-neutral (mirrors the
 * `MessageMedia` wire shape in @pendi/types) and kept as a local interface so
 * the data layer stays decoupled from the types package — like the flat reply
 * snapshot fields below. The `message` table is SCHEMALESS, so this needs no
 * migration; `SELECT *` round-trips it.
 */
export interface MessageMediaRow {
  kind:
    | "gif"
    | "sticker"
    | "clip"
    | "meme"
    | "image"
    | "video"
    | "file"
    | "audio";
  source: "klipy" | "upload";
  /** Display url for klipy (CDN). OMITTED for uploads — stored as `key`, with a
   *  presigned GET minted on read so the client never sees the raw key. */
  url?: string;
  previewUrl?: string;
  mp4Url?: string;
  width?: number;
  height?: number;
  blurPreview?: string;
  title?: string;
  mimeType?: string;
  sourceId?: string;
  /** S3 object key for uploads (server-only; never serialized to clients). */
  key?: string;
  filename?: string;
  size?: number;
  /** Voice note: clip length (ms) + amplitude bars (0–100) for the player. */
  durationMs?: number;
  waveform?: number[];
}

/** Resolved link preview persisted on a message row. */
export interface MessageEmbedRow {
  url: string;
  title?: string;
  description?: string;
  thumbnailUrl?: string;
  siteName?: string;
  embedUrl?: string;
}

/** A frozen reply snapshot: parent record id + author name + text preview. */
export interface MessageReplyRow {
  id: string;
  senderName: string;
  text: string;
}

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
  /** May be empty for an attachment-only message. */
  text: string;
  /** Attachments (Klipy picks + user uploads). */
  attachments?: MessageMediaRow[];
  /** Frozen snapshots of the parent message(s) this one replies to. */
  replyTos?: MessageReplyRow[];
  /** Resolved link previews (filled async after send). */
  embeds?: MessageEmbedRow[];
  /** Author explicitly removed previews — async resolution must not re-add them. */
  embedsCleared?: boolean;
  /** Set once edited. */
  editedAt?: string;
  /** Soft-delete tombstone. */
  deleted?: boolean;
  deletedAt?: string;
  deletedBy?: string;
  /** Client idempotency key — lets the optimistic bubble reconcile with the echo. */
  clientMsgId?: string;
  createdAt: string;
  // ── Legacy single-attachment / single-reply fields (rows written before the
  //    parity refactor). Read-only; new writes use attachments[]/replyTos[].
  //    toWire maps these forward so old messages still render. ──
  media?: MessageMediaRow;
  replyToId?: string;
  replyToSender?: string;
  replyToText?: string;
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
   * Merge a partial patch onto a message — used for edit (text/editedAt),
   * soft-delete (deleted/deletedAt/deletedBy), and embed resolution (embeds).
   * Undefined keys are dropped so we never write nulls. Returns the updated row.
   */
  async update(
    id: string,
    patch: Partial<Omit<MessageRow, "id">>,
  ): Promise<MessageRow | null> {
    const data = Object.fromEntries(
      Object.entries(patch).filter(([, v]) => v !== undefined),
    );
    await this.db.query(`UPDATE type::record('message', $id) MERGE $data;`, {
      id,
      data,
    });
    return this.byId(id);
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

  /** Messages the user SENT within a UTC-ISO window — for per-day tracker
   *  derivation (the caller buckets `createdAt` by local day). Optionally scoped
   *  to one conversation (a specific DM/circle). Returns raw timestamps + the
   *  conversation id so a "distinct people talked to" count is derivable. */
  async sentBetween(
    userId: string,
    fromTs: string,
    toTs: string,
    conversation?: string,
  ): Promise<Array<{ createdAt: string; conversation: string }>> {
    const convClause = conversation ? "AND conversation = $conv" : "";
    const [rows] = await this.db.query<
      [Array<{ createdAt?: string; conversation?: string }>]
    >(
      `SELECT createdAt, conversation FROM message
        WHERE sender = $uid ${convClause}
          AND createdAt >= $from AND createdAt <= $to;`,
      { uid: userId, conv: conversation, from: fromTs, to: toTs },
    );
    return (rows ?? [])
      .filter((r) => typeof r.createdAt === "string")
      .map((r) => ({
        createdAt: String(r.createdAt),
        conversation: String(r.conversation ?? ""),
      }));
  }

  /** Messages OTHERS sent to the user's conversations within a UTC-ISO window —
   *  the inbound mirror of `sentBetween` (same tracker derivation, opposite
   *  direction). Scoping to one conversation is how "messages they've sent me"
   *  stays one person's: a DM has exactly two senders. */
  async receivedBetween(
    userId: string,
    fromTs: string,
    toTs: string,
    conversation?: string,
  ): Promise<Array<{ createdAt: string; conversation: string }>> {
    const convClause = conversation ? "AND conversation = $conv" : "";
    const [rows] = await this.db.query<
      [Array<{ createdAt?: string; conversation?: string }>]
    >(
      `SELECT createdAt, conversation FROM message
        WHERE sender != $uid ${convClause}
          AND createdAt >= $from AND createdAt <= $to;`,
      { uid: userId, conv: conversation, from: fromTs, to: toTs },
    );
    return (rows ?? [])
      .filter((r) => typeof r.createdAt === "string")
      .map((r) => ({
        createdAt: String(r.createdAt),
        conversation: String(r.conversation ?? ""),
      }));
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
