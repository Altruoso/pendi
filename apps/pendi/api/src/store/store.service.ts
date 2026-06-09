import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { OnboardingProfile, PlanHistoryEntry } from '@pendi/types';
import type { Store, StoredUser } from './store.interface';
import { MemoryStore } from './memory.store';
import { SurrealStore } from './surreal.store';

export type { StoredUser } from './store.interface';

/**
 * Facade over the persistence strategy. Uses **SurrealDB when `SURREALDB_URL` is
 * configured and reachable**; otherwise falls back to an in-memory store (so dev/
 * CI still work). All controllers depend on this; the backing store is swappable.
 */
@Injectable()
export class StoreService implements Store, OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(StoreService.name);
  private impl: Store = new MemoryStore();

  constructor(private readonly config: ConfigService) {}

  get kind(): string {
    return this.impl.kind;
  }

  async onModuleInit(): Promise<void> {
    const url = this.config.get<string>('SURREALDB_URL');
    if (url) {
      const surreal = new SurrealStore({
        url,
        namespace: this.config.get<string>('SURREALDB_NAMESPACE') ?? 'pendi',
        database: this.config.get<string>('SURREALDB_DATABASE') ?? 'pendi',
        username: this.config.get<string>('SURREALDB_USER') ?? 'root',
        password: this.config.get<string>('SURREALDB_PASS') ?? 'root',
      });
      try {
        await surreal.init();
        this.impl = surreal;
        this.logger.log(`Persistence: SurrealDB (${url}).`);
        return;
      } catch (err) {
        this.logger.error(
          `SurrealDB unreachable (${(err as Error).message}) — falling back to in-memory store. Data will NOT persist.`,
        );
      }
    } else {
      this.logger.warn('SURREALDB_URL not set — using in-memory store.');
    }
    await this.impl.init();
  }

  async onModuleDestroy(): Promise<void> {
    await this.impl.close?.();
  }

  init(): Promise<void> {
    return this.impl.init();
  }
  createUser(user: StoredUser): Promise<StoredUser> {
    return this.impl.createUser(user);
  }
  getUserByEmail(email: string): Promise<StoredUser | null> {
    return this.impl.getUserByEmail(email);
  }
  getUserById(id: string): Promise<StoredUser | null> {
    return this.impl.getUserById(id);
  }
  getProfile(userId: string): Promise<OnboardingProfile | null> {
    return this.impl.getProfile(userId);
  }
  saveProfile(
    userId: string,
    profile: OnboardingProfile,
  ): Promise<OnboardingProfile> {
    return this.impl.saveProfile(userId, profile);
  }
  addHistory(userId: string, entries: PlanHistoryEntry[]): Promise<void> {
    return this.impl.addHistory(userId, entries);
  }
  getHistory(userId: string): Promise<PlanHistoryEntry[]> {
    return this.impl.getHistory(userId);
  }
}
