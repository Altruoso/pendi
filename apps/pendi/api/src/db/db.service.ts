import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Surreal } from 'surrealdb';
import { connectSurreal } from '../store/surreal-connect';

/** Object-storage bucket for profile avatars (file backend; see docker-compose). */
export const AVATAR_BUCKET = 'avatars';

/**
 * Owns the app-domain SurrealDB connection and the schema (tables + indexes).
 * Repositories (db/base.repository.ts) borrow the connection from here —
 * the same pattern as syren's DbService. Better Auth keeps its own connection
 * (auth.module) since it manages its own schema.
 */
@Injectable()
export class DbService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DbService.name);
  private db!: Surreal;
  private connected = false;
  /** True once the avatar bucket is defined (needs the server's `files` cap). */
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
    await this.defineSchema();
    this.connected = true;
    this.logger.log('App-domain SurrealDB connected.');
  }

  private async defineSchema(): Promise<void> {
    await this.db.query(`
      DEFINE TABLE IF NOT EXISTS profile SCHEMALESS;
      DEFINE TABLE IF NOT EXISTS schedule SCHEMALESS;
      DEFINE TABLE IF NOT EXISTS override SCHEMALESS;
      DEFINE TABLE IF NOT EXISTS avatar SCHEMALESS;
      DEFINE TABLE IF NOT EXISTS tracked_media SCHEMALESS;
      DEFINE TABLE IF NOT EXISTS media_release SCHEMALESS;
      DEFINE TABLE IF NOT EXISTS todo SCHEMALESS;
      DEFINE TABLE IF NOT EXISTS reminder SCHEMALESS;
      DEFINE TABLE IF NOT EXISTS focus_session SCHEMALESS;
      DEFINE TABLE IF NOT EXISTS exam_plan SCHEMALESS;
      DEFINE TABLE IF NOT EXISTS friendship SCHEMALESS;
      DEFINE TABLE IF NOT EXISTS meetup SCHEMALESS;
      DEFINE TABLE IF NOT EXISTS chat_message SCHEMALESS;
      DEFINE INDEX IF NOT EXISTS schedule_user ON schedule FIELDS user;
      DEFINE INDEX IF NOT EXISTS override_user_date ON override FIELDS user, date;
      DEFINE INDEX IF NOT EXISTS tracked_media_user ON tracked_media FIELDS user;
      DEFINE INDEX IF NOT EXISTS tracked_media_unique ON tracked_media FIELDS user, provider, externalId UNIQUE;
      DEFINE INDEX IF NOT EXISTS media_release_at ON media_release FIELDS releaseAt;
      DEFINE INDEX IF NOT EXISTS todo_user ON todo FIELDS user;
      DEFINE INDEX IF NOT EXISTS reminder_user ON reminder FIELDS user;
      DEFINE INDEX IF NOT EXISTS reminder_due ON reminder FIELDS status, dueAt;
      DEFINE INDEX IF NOT EXISTS focus_user ON focus_session FIELDS user;
      DEFINE INDEX IF NOT EXISTS exam_plan_user ON exam_plan FIELDS user;
      DEFINE INDEX IF NOT EXISTS friendship_requester ON friendship FIELDS requester;
      DEFINE INDEX IF NOT EXISTS friendship_addressee ON friendship FIELDS addressee;
      DEFINE INDEX IF NOT EXISTS meetup_proposer ON meetup FIELDS proposer;
      DEFINE INDEX IF NOT EXISTS meetup_invitee ON meetup FIELDS invitee;
      DEFINE INDEX IF NOT EXISTS chat_user ON chat_message FIELDS user;
    `);
    try {
      await this.db.query(
        `DEFINE BUCKET IF NOT EXISTS ${AVATAR_BUCKET} BACKEND "file:/data/buckets/avatars";`,
      );
      this.avatarsEnabled = true;
    } catch (err) {
      this.logger.warn(
        `Avatar bucket unavailable (${(err as Error).message}). Start SurrealDB ` +
          `with "--allow-experimental files" and SURREAL_BUCKET_FOLDER_ALLOWLIST.`,
      );
    }
  }

  getDb(): Surreal {
    if (!this.connected) throw new Error('Pendi DB not connected');
    return this.db;
  }

  async onModuleDestroy(): Promise<void> {
    if (this.connected) await this.db.close();
  }
}
