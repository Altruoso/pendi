import {
  Global,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Surreal } from 'surrealdb';
import { connectSurreal } from '@pendi/data';

/**
 * The admin console's own connection, pointing at the SAME namespace and
 * database as the user-facing API. It deliberately does NOT call
 * `defineCoreSchema`: the main API owns the app schema, and this one defines
 * only its own audit-log table.
 */
@Global()
@Injectable()
export class DbService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DbService.name);
  private db!: Surreal;
  private connected = false;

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
    // Append-only, and the one table this app owns.
    await this.db.query(`
      DEFINE TABLE IF NOT EXISTS admin_audit SCHEMALESS;
      DEFINE INDEX IF NOT EXISTS admin_audit_at ON admin_audit FIELDS at;
      DEFINE INDEX IF NOT EXISTS admin_audit_entity ON admin_audit FIELDS entity;
      DEFINE INDEX IF NOT EXISTS admin_audit_admin ON admin_audit FIELDS adminEmail;
      DEFINE INDEX IF NOT EXISTS admin_audit_action ON admin_audit FIELDS action;
    `);
    this.connected = true;
    this.logger.log('Admin SurrealDB connected.');
  }

  getDb(): Surreal {
    if (!this.connected) throw new Error('Admin DB not connected');
    return this.db;
  }

  async onModuleDestroy(): Promise<void> {
    if (this.connected) await this.db.close();
  }
}
