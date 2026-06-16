import {
  Global,
  Inject,
  Logger,
  Module,
  type OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { connectSurreal } from '@pendi/data';
import { defineSchema } from '@pendi/surreal-better-auth';
import type { Surreal } from 'surrealdb';
import {
  ADMIN_BETTER_AUTH,
  createAdminAuth,
  type AdminAuthInstance,
} from './better-auth';
import { AdminGuard } from './admin.guard';

/** Holds the dedicated Better Auth DB connection so it can close on shutdown. */
const ADMIN_AUTH_DB = Symbol('ADMIN_AUTH_DB');

@Global()
@Module({
  providers: [
    {
      provide: ADMIN_AUTH_DB,
      inject: [ConfigService],
      useFactory: async (config: ConfigService): Promise<Surreal> => {
        const db = await connectSurreal({
          url: config.get<string>('SURREALDB_URL') ?? 'ws://localhost:8000/rpc',
          namespace: config.get<string>('SURREALDB_NAMESPACE') ?? 'pendi',
          database: config.get<string>('SURREALDB_DATABASE') ?? 'pendi',
          username: config.get<string>('SURREALDB_USER') ?? 'root',
          password: config.get<string>('SURREALDB_PASS') ?? 'root',
        });
        // Idempotent; the main API already owns these tables, this just makes
        // the admin self-sufficient if it happens to boot first.
        await defineSchema(db, [
          'user',
          'session',
          'account',
          'verification',
          'deviceCode',
        ]);
        new Logger('AdminAuthModule').log(
          'Admin Better Auth connected to SurrealDB.',
        );
        return db;
      },
    },
    {
      provide: ADMIN_BETTER_AUTH,
      inject: [ADMIN_AUTH_DB, ConfigService],
      useFactory: (db: Surreal, config: ConfigService): AdminAuthInstance =>
        createAdminAuth({
          db,
          secret:
            config.get<string>('BETTER_AUTH_SECRET') ??
            'dev-insecure-secret-change-me',
          baseURL:
            config.get<string>('BETTER_AUTH_URL') ?? 'http://localhost:3000',
          trustedOrigins: config
            .get<string>('CORS_ORIGIN')
            ?.split(',')
            .map((o) => o.trim()) ?? ['http://localhost:5173'],
        }),
    },
    AdminGuard,
  ],
  exports: [ADMIN_BETTER_AUTH, AdminGuard],
})
export class AdminAuthModule implements OnModuleDestroy {
  constructor(@Inject(ADMIN_AUTH_DB) private readonly authDb: Surreal) {}

  /** Close the dedicated Better Auth connection on shutdown (see main.ts
   *  enableShutdownHooks). */
  async onModuleDestroy(): Promise<void> {
    await this.authDb.close();
  }
}
