import { env } from '$env/dynamic/public';

/**
 * The user-facing Pendi API base (including `/api`). Admins log in here with
 * their normal account; Better Auth lives at `${PENDI_API_URL}/auth`.
 */
export const PENDI_API_URL = (env.PUBLIC_PENDI_API_URL ?? 'http://localhost:3000/api').replace(
	/\/+$/,
	''
);

/** The admin API base (including `/admin/api`). */
export const ADMIN_API_URL = (
	env.PUBLIC_ADMIN_API_URL ?? 'http://localhost:3001/admin/api'
).replace(/\/+$/, '');
