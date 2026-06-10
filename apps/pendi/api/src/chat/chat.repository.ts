import { Injectable } from '@nestjs/common';
import { ChatMessage } from '@pendi/types';
import { BaseRepository } from '../db/base.repository';
import { DbService } from '../db/db.service';

const USER_WHERE = `(user = $uid OR user = type::record('user', $uid))`;

@Injectable()
export class ChatMessageRepository extends BaseRepository {
  protected tableName = 'chat_message';
  constructor(db: DbService) {
    super(db);
  }

  async append(
    userId: string,
    msg: Omit<ChatMessage, 'id'>,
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

  async clear(userId: string): Promise<void> {
    await this.db.query(`DELETE chat_message WHERE ${USER_WHERE};`, {
      uid: userId,
    });
  }
}
