import {
  ChatMessage,
  type ChatCard,
  type ChatCommitRequest,
} from "@pendi/types";
import { BaseRepository } from "../base.repository";

const USER_WHERE = `(user = $uid OR user = type::record('user', $uid))`;

/** Order-independent serialization — the DB round-trip can reorder object keys,
 *  so a preview's stored `commit` must match the confirmed one by VALUE, not by
 *  literal key order. */
function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === "object")
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, val]) => [k, canonical(val)]),
    );
  return v;
}

export class ChatMessageRepository extends BaseRepository {
  protected tableName = "chat_message";

  async append(
    userId: string,
    msg: Omit<ChatMessage, "id">,
  ): Promise<ChatMessage> {
    const created = await this.create({ ...msg, user: userId });
    return ChatMessage.parse(created);
  }

  /** Most recent `limit` messages, oldest→newest. */
  async history(userId: string, limit = 30): Promise<ChatMessage[]> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT *, meta::id(id) AS id FROM chat_message WHERE ${USER_WHERE}
        ORDER BY createdAt DESC LIMIT $limit;`,
      { uid: userId, limit },
    );
    return (rows ?? [])
      .map((r) => ChatMessage.safeParse(this.plain(r)))
      .flatMap((p) => (p.success ? [p.data] : []))
      .reverse();
  }

  /**
   * A preview card's own Confirm commits it OUTSIDE the streaming turn, so swap
   * that ONE card in its stored message to the committed form — a reload then
   * can't re-offer (and re-run) it, while the turn's OTHER pending previews stay
   * live. Matches the most recent assistant message carrying a preview whose
   * `commit` equals the confirmed call. No-op if none matches (already settled).
   */
  async settlePreview(
    userId: string,
    commit: ChatCommitRequest,
    committed: { summary: string; card?: ChatCard },
  ): Promise<void> {
    const recent = await this.history(userId, 12);
    const key = JSON.stringify(canonical([commit.tool, commit.input]));
    for (let i = recent.length - 1; i >= 0; i--) {
      const m = recent[i];
      if (m.role !== "assistant" || !m.tools?.length) continue;
      const ti = m.tools.findIndex(
        (t) =>
          t.card?.kind === "preview" &&
          t.card.commit &&
          JSON.stringify(
            canonical([t.card.commit.tool, t.card.commit.input]),
          ) === key,
      );
      if (ti === -1) continue;
      const tools = m.tools.map((t, j) =>
        j === ti
          ? {
              name: t.name,
              summary: committed.summary,
              ...(committed.card ? { card: committed.card } : {}),
            }
          : t,
      );
      await this.merge(m.id as string, { tools } as Partial<ChatMessage>);
      return;
    }
  }

  /**
   * The mirror of {@link settlePreview} for a declined preview: flag that ONE
   * card `dismissed` in its stored message so a reopened/reloaded chat renders
   * it settled ("not done") rather than re-offering the buttons. Matches the
   * most recent assistant message carrying a preview whose `commit` equals the
   * dismissed call. No-op if none matches (already settled).
   */
  async dismissPreview(
    userId: string,
    commit: ChatCommitRequest,
  ): Promise<void> {
    const recent = await this.history(userId, 12);
    const key = JSON.stringify(canonical([commit.tool, commit.input]));
    for (let i = recent.length - 1; i >= 0; i--) {
      const m = recent[i];
      if (m.role !== "assistant" || !m.tools?.length) continue;
      const ti = m.tools.findIndex(
        (t) =>
          t.card?.kind === "preview" &&
          t.card.commit &&
          JSON.stringify(
            canonical([t.card.commit.tool, t.card.commit.input]),
          ) === key,
      );
      if (ti === -1) continue;
      const tools = m.tools.map((t, j) =>
        j === ti && t.card?.kind === "preview"
          ? { ...t, card: { ...t.card, dismissed: true } }
          : t,
      );
      await this.merge(m.id as string, { tools } as Partial<ChatMessage>);
      return;
    }
  }

  async clear(userId: string): Promise<void> {
    await this.db.query(`DELETE chat_message WHERE ${USER_WHERE};`, {
      uid: userId,
    });
  }
}
