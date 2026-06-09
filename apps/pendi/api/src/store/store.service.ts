import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Surreal } from 'surrealdb';
import type { OnboardingProfile, PlanHistoryEntry } from '@pendi/types';

/** A user record as stored (includes the password hash; never returned raw). */
export interface StoredUser {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
}

/**
 * Persistence for accounts, web profiles, and plan history. Backed by SurrealDB
 * when it's reachable; otherwise an in-memory fallback so the API still works in
 * dev/CI and degrades gracefully. (Web profiles live server-side — see ARCHITECTURE.md.)
 */
@Injectable()
export class StoreService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(StoreService.name);
  private db: Surreal | null = null;
  private useDb = false;

  // In-memory fallback
  private readonly memUsers = new Map<string, StoredUser>(); // by id
  private readonly memUsersByEmail = new Map<string, StoredUser>();
  private readonly memProfiles = new Map<string, OnboardingProfile>();
  private readonly memHistory = new Map<string, PlanHistoryEntry[]>();

  // ── Users ──────────────────────────────────────────────────────────────
  createUser(user: StoredUser): StoredUser {
    this.memUsers.set(user.id, user);
    this.memUsersByEmail.set(user.email.toLowerCase(), user);
    if (this.useDb && this.db) {
      this.db
        .query(`UPSERT type::thing('user', $id) CONTENT $data;`, {
          id: user.id,
          data: user,
        })
        .catch((err: unknown) => this.fallback(err));
    }
    return user;
  }

  getUserByEmail(email: string): StoredUser | null {
    return this.memUsersByEmail.get(email.toLowerCase()) ?? null;
  }

  getUserById(id: string): StoredUser | null {
    return this.memUsers.get(id) ?? null;
  }

  constructor(private readonly config: ConfigService) {}

  async onModuleInit(): Promise<void> {
    const url = this.config.get<string>('SURREALDB_URL');
    if (!url) {
      this.logger.warn('SURREALDB_URL not set — using in-memory store.');
      return;
    }
    try {
      const db = new Surreal();
      await db.connect(url);
      await db.signin({
        username: this.config.get<string>('SURREALDB_USER') ?? 'root',
        password: this.config.get<string>('SURREALDB_PASS') ?? 'root',
      });
      await db.use({
        namespace: this.config.get<string>('SURREALDB_NAMESPACE') ?? 'pendi',
        database: this.config.get<string>('SURREALDB_DATABASE') ?? 'pendi',
      });
      this.db = db;
      this.useDb = true;
      this.logger.log('Connected to SurrealDB.');
    } catch (err) {
      this.logger.warn(
        `SurrealDB unavailable (${(err as Error).message}) — using in-memory store.`,
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.db?.close();
  }

  async getProfile(userId: string): Promise<OnboardingProfile | null> {
    if (this.useDb && this.db) {
      try {
        const res = await this.db.query<[OnboardingProfile[]]>(
          `SELECT * FROM type::thing('profile', $id);`,
          { id: userId },
        );
        return res[0]?.[0] ?? null;
      } catch (err) {
        this.fallback(err);
      }
    }
    return this.memProfiles.get(userId) ?? null;
  }

  async saveProfile(
    userId: string,
    profile: OnboardingProfile,
  ): Promise<OnboardingProfile> {
    this.memProfiles.set(userId, profile);
    if (this.useDb && this.db) {
      try {
        await this.db.query(
          `UPSERT type::thing('profile', $id) CONTENT $data;`,
          { id: userId, data: profile },
        );
      } catch (err) {
        this.fallback(err);
      }
    }
    return profile;
  }

  /** Append history entries (the interests featured on a generated day). */
  async addHistory(userId: string, entries: PlanHistoryEntry[]): Promise<void> {
    if (entries.length === 0) return;
    const list = this.memHistory.get(userId) ?? [];
    list.unshift(...entries);
    this.memHistory.set(userId, list.slice(0, 120));
    if (this.useDb && this.db) {
      try {
        for (const e of entries) {
          await this.db.query(`CREATE history CONTENT $data;`, {
            data: { userId, ...e },
          });
        }
      } catch (err) {
        this.fallback(err);
      }
    }
  }

  async getHistory(userId: string): Promise<PlanHistoryEntry[]> {
    if (this.useDb && this.db) {
      try {
        const res = await this.db.query<[PlanHistoryEntry[]]>(
          `SELECT date, interest, activityType FROM history
             WHERE userId = $id ORDER BY date DESC LIMIT 90;`,
          { id: userId },
        );
        if (res[0]?.length) return res[0];
      } catch (err) {
        this.fallback(err);
      }
    }
    return this.memHistory.get(userId) ?? [];
  }

  private fallback(err: unknown): void {
    this.logger.warn(
      `SurrealDB query failed (${(err as Error).message}) — falling back to memory.`,
    );
    this.useDb = false;
  }
}
