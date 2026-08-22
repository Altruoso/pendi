import { betterAuth } from 'better-auth';
import { bearer } from 'better-auth/plugins';
import { surrealAdapter } from '@pendi/surreal-better-auth';
import type { Surreal } from 'surrealdb';

export const ADMIN_BETTER_AUTH = Symbol('ADMIN_BETTER_AUTH');

export interface AdminAuthDeps {
  db: Surreal;
  secret: string;
  baseURL: string;
  trustedOrigins: string[];
}

/**
 * VALIDATES sessions and nothing else: it mounts no routes, exposes no
 * sign-in/sign-up and sends no mail (hence no `emailAndPassword`). Sharing the
 * main API's secret and SurrealDB is what lets it verify a bearer token minted
 * there. Admin ACCESS is granted by `AdminGuard`'s allowlist, never by this.
 */
export function createAdminAuth(deps: AdminAuthDeps) {
  return betterAuth({
    database: surrealAdapter(deps.db),
    secret: deps.secret,
    baseURL: deps.baseURL,
    basePath: '/api/auth',
    trustedOrigins: deps.trustedOrigins,
    plugins: [bearer()],
  });
}

export type AdminAuthInstance = ReturnType<typeof createAdminAuth>;
