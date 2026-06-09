import { Surreal } from 'surrealdb';
import { OnboardingProfile, type PlanHistoryEntry } from '@pendi/types';
import type { Store, StoredUser } from './store.interface';

export interface SurrealConfig {
  url: string;
  namespace: string;
  database: string;
  username: string;
  password: string;
}

interface UserRow {
  uid: string;
  email: string;
  name: string;
  passwordHash: string;
}
interface HistoryRow {
  date: string;
  interest?: string | null;
  activityType?: string | null;
}

/**
 * Real persistence on SurrealDB v3 (via the v2.x JS SDK). Schemaless tables with
 * a unique index on user email. Records are keyed by the app's own uuids
 * (`type::record('user', uid)`), with `uid` stored as a field for easy retrieval.
 */
export class SurrealStore implements Store {
  readonly kind = 'surrealdb';
  private readonly db = new Surreal();

  constructor(private readonly cfg: SurrealConfig) {}

  async init(): Promise<void> {
    // Connect as root WITHOUT selecting a namespace/database — they may not exist
    // yet, and SurrealDB v3 rejects selecting a missing namespace.
    await this.db.connect(new URL(this.cfg.url), {
      authentication: {
        username: this.cfg.username,
        password: this.cfg.password,
      },
    });

    // Identifiers can't be parameterized in DDL; restrict to a safe charset.
    const ns = this.ident(this.cfg.namespace);
    const db = this.ident(this.cfg.database);

    // Create the namespace/database, then select them and define the schema.
    await this.db.query(`DEFINE NAMESPACE IF NOT EXISTS ${ns};`);
    await this.db.use({ namespace: ns });
    await this.db.query(`DEFINE DATABASE IF NOT EXISTS ${db};`);
    await this.db.use({ namespace: ns, database: db });
    await this.db.query(`
      DEFINE TABLE IF NOT EXISTS user SCHEMALESS;
      DEFINE INDEX IF NOT EXISTS user_email ON TABLE user FIELDS email UNIQUE;
      DEFINE TABLE IF NOT EXISTS profile SCHEMALESS;
      DEFINE TABLE IF NOT EXISTS history SCHEMALESS;
    `);
  }

  private ident(value: string): string {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(value)) {
      throw new Error(`Unsafe SurrealDB identifier: ${value}`);
    }
    return value;
  }

  async close(): Promise<void> {
    await this.db.close();
  }

  async createUser(user: StoredUser): Promise<StoredUser> {
    await this.db.query(
      `CREATE type::record('user', $uid) CONTENT {
         uid: $uid, email: $email, name: $name, passwordHash: $hash
       };`,
      {
        uid: user.id,
        email: user.email.toLowerCase(),
        name: user.name,
        hash: user.passwordHash,
      },
    );
    return user;
  }

  async getUserByEmail(email: string): Promise<StoredUser | null> {
    const [rows] = await this.db.query<[UserRow[]]>(
      `SELECT * FROM user WHERE email = $email LIMIT 1;`,
      { email: email.toLowerCase() },
    );
    return rows?.[0] ? this.toUser(rows[0]) : null;
  }

  async getUserById(id: string): Promise<StoredUser | null> {
    const [rows] = await this.db.query<[UserRow[]]>(
      `SELECT * FROM type::record('user', $uid);`,
      { uid: id },
    );
    return rows?.[0] ? this.toUser(rows[0]) : null;
  }

  async getProfile(userId: string): Promise<OnboardingProfile | null> {
    const [rows] = await this.db.query<[unknown[]]>(
      `SELECT * FROM type::record('profile', $uid);`,
      { uid: userId },
    );
    if (!rows?.[0]) return null;
    const parsed = OnboardingProfile.safeParse(rows[0]);
    return parsed.success ? parsed.data : null;
  }

  async saveProfile(
    userId: string,
    profile: OnboardingProfile,
  ): Promise<OnboardingProfile> {
    await this.db.query(`UPSERT type::record('profile', $uid) CONTENT $data;`, {
      uid: userId,
      data: profile,
    });
    return profile;
  }

  async addHistory(userId: string, entries: PlanHistoryEntry[]): Promise<void> {
    for (const e of entries) {
      await this.db.query(`CREATE history CONTENT $data;`, {
        data: {
          userId,
          date: e.date,
          interest: e.interest ?? null,
          activityType: e.activityType ?? null,
        },
      });
    }
  }

  async getHistory(userId: string): Promise<PlanHistoryEntry[]> {
    const [rows] = await this.db.query<[HistoryRow[]]>(
      `SELECT date, interest, activityType FROM history
         WHERE userId = $uid ORDER BY date DESC LIMIT 90;`,
      { uid: userId },
    );
    return (rows ?? []).map((r) => ({
      date: r.date,
      interest: r.interest ?? undefined,
      activityType:
        (r.activityType as PlanHistoryEntry['activityType']) ?? undefined,
    }));
  }

  private toUser(row: UserRow): StoredUser {
    return {
      id: row.uid,
      email: row.email,
      name: row.name,
      passwordHash: row.passwordHash,
    };
  }
}
