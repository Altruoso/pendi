import { Global, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { defineSchema } from '@pendi/surreal-better-auth';
import type { Surreal } from 'surrealdb';
import { connectSurreal } from '../store/surreal-connect';
import { StoreService } from '../store/store.service';
import { MAIL_SENDER, type MailSender } from '../mail/mail.interface';
import { BETTER_AUTH, createAuth, type AuthInstance } from './better-auth';
import { AuthGuard } from './auth.guard';

/** Holds the Better Auth DB connection so we can close it on shutdown. */
const AUTH_DB = Symbol('AUTH_DB');

@Global()
@Module({
  providers: [
    {
      provide: AUTH_DB,
      inject: [ConfigService],
      useFactory: async (config: ConfigService): Promise<Surreal> => {
        const db = await connectSurreal({
          url: config.get<string>('SURREALDB_URL') ?? 'ws://localhost:8000/rpc',
          namespace: config.get<string>('SURREALDB_NAMESPACE') ?? 'pendi',
          database: config.get<string>('SURREALDB_DATABASE') ?? 'pendi',
          username: config.get<string>('SURREALDB_USER') ?? 'root',
          password: config.get<string>('SURREALDB_PASS') ?? 'root',
        });
        await defineSchema(db);
        new Logger('AuthModule').log('Better Auth connected to SurrealDB.');
        return db;
      },
    },
    {
      provide: BETTER_AUTH,
      inject: [AUTH_DB, MAIL_SENDER, ConfigService, StoreService],
      useFactory: (
        db: Surreal,
        mail: MailSender,
        config: ConfigService,
        store: StoreService,
      ): AuthInstance =>
        createAuth({
          db,
          mail,
          onDeleteUser: (userId) => store.deleteAllUserData(userId),
          secret:
            config.get<string>('BETTER_AUTH_SECRET') ??
            'dev-insecure-secret-change-me',
          baseURL:
            config.get<string>('BETTER_AUTH_URL') ?? 'http://localhost:3000',
          webURL:
            config.get<string>('PUBLIC_URL') ??
            config.get<string>('CORS_ORIGIN')?.split(',')[0].trim() ??
            'http://localhost:5173',
          trustedOrigins: config
            .get<string>('CORS_ORIGIN')
            ?.split(',')
            .map((o) => o.trim()) ?? ['http://localhost:5173'],
        }),
    },
    AuthGuard,
  ],
  exports: [BETTER_AUTH, AuthGuard],
})
export class AuthModule {}
