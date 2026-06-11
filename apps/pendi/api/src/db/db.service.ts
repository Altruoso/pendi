import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Surreal } from 'surrealdb';
import {
  connectSurreal,
  defineAvatarBucket,
  defineCoreSchema,
  type DbHandle,
} from '@pendi/data';

/**
 * Owns the app-domain SurrealDB connection lifecycle; the schema and the
 * repositories themselves live in @pendi/data (shared with the native app's
 * embedded engine). Implements DbHandle so package repositories can be
 * constructed directly over this service. Better Auth keeps its own
 * connection (auth.module) since it manages its own schema.
 */
@Injectable()
export class DbService implements OnModuleInit, OnModuleDestroy, DbHandle {
  private readonly logger = new Logger(DbService.name);
  private db!: Surreal;
  private connected = false;
  /** True once the avatar bucket is defined (needs the server's `files` cap).
   *  When false, AvatarRepository stores inline base64 instead. */
  avatarsEnabled = false;

  constructor(private readonly config: ConfigService) {}

  async onModuleInit(): Promise<void> {
    this.db = await connectSurreal({
      url:
        this.config.get<string>('SURREALDB_URL') ?? 'ws://localhost:8000/rpc',
      namespace: this.config.get<string>('SURREALDB_NAMESPACE') ?? 'pendi',
      database: this.config.get<string>('SURREALDB_DATABASE') ?? 'pendi',
      username: this.config.get<string>('SURREALDB_USER') ?? 'root',
      password: this.config.get<string>('SURREALDB_PASS') ?? 'root',
    });
    await defineCoreSchema(this.db);
    try {
      await defineAvatarBucket(this.db, {
        backend: 'file:/data/buckets/avatars',
      });
      this.avatarsEnabled = true;
    } catch (err) {
      this.logger.warn(
        `Avatar bucket unavailable (${(err as Error).message}); storing ` +
          `avatars inline. For bucket storage start SurrealDB with ` +
          `"--allow-experimental files" and SURREAL_BUCKET_FOLDER_ALLOWLIST.`,
      );
    }
    this.connected = true;
    this.logger.log('App-domain SurrealDB connected.');
  }

  getDb(): Surreal {
    if (!this.connected) throw new Error('Pendi DB not connected');
    return this.db;
  }

  async onModuleDestroy(): Promise<void> {
    if (this.connected) await this.db.close();
  }
}
