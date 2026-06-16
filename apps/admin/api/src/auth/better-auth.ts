import { betterAuth } from 'better-auth';
import { bearer } from 'better-auth/plugins';
import { surrealAdapter } from '@pendi/surreal-better-auth';
import type { Surreal } from 'surrealdb';

/** DI token for the admin's (read-only) Better Auth instance. */
export const ADMIN_BETTER_AUTH = Symbol('ADMIN_BETTER_AUTH');

export interface AdminAuthDeps {
  db: Surreal;
  secret: string;
  baseURL: string;
  trustedOrigins: string[];
}

/**
 * A minimal Better Auth instance used ONLY to validate sessions — it never
 * mounts routes or sends mail. Because it shares the main API's secret and the
 * same SurrealDB (where sessions are persisted), it can verify the bearer token
 * the admin web obtained by logging into the normal Pendi backend. The
 * allowlist check on top (AdminGuard) is what actually grants admin access.
 */
export function createAdminAuth(deps: AdminAuthDeps) {
  return betterAuth({
    database: surrealAdapter(deps.db),
    secret: deps.secret,
    baseURL: deps.baseURL,
    basePath: '/api/auth',
    trustedOrigins: deps.trustedOrigins,
    emailAndPassword: { enabled: true },
    plugins: [bearer()],
  });
}

export type AdminAuthInstance = ReturnType<typeof createAdminAuth>;
