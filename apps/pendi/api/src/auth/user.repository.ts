import { Injectable } from '@nestjs/common';
import { BaseRepository } from '../db/base.repository';
import { DbService } from '../db/db.service';

/** Minimal public account info (from the Better Auth `user` table). */
export interface PublicUserRow {
  id: string;
  name: string;
  email: string;
}

/** Read-only views over Better Auth's `user` table (it owns the writes). */
@Injectable()
export class UserRepository extends BaseRepository {
  protected tableName = 'user';
  constructor(db: DbService) {
    super(db);
  }

  async findByEmail(email: string): Promise<PublicUserRow | null> {
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(
      `SELECT meta::id(id) AS id, name, email FROM user
        WHERE string::lowercase(email) = string::lowercase($email) LIMIT 1;`,
      { email },
    );
    const r = rows?.[0];
    return r
      ? {
          id: String(r.id),
          name: String(r.name ?? ''),
          email: String(r.email ?? ''),
        }
      : null;
  }

  async publicById(userId: string): Promise<PublicUserRow | null> {
    const [rows] = await this.db.query<[Record<string, unknown>[]]>(
      `SELECT meta::id(id) AS id, name, email FROM type::record('user', $uid);`,
      { uid: userId },
    );
    const r = rows?.[0];
    return r
      ? {
          id: String(r.id),
          name: String(r.name ?? ''),
          email: String(r.email ?? ''),
        }
      : null;
  }

  async emailById(userId: string): Promise<string | null> {
    return (await this.publicById(userId))?.email ?? null;
  }
}
