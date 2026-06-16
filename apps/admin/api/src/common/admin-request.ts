import { SetMetadata } from '@nestjs/common';
import type { Request } from 'express';

/** The authenticated admin, attached to the request by AdminGuard. */
export interface AdminContext {
  /** Better Auth user id of the signed-in admin. */
  userId: string;
  /** Lower-cased email (already verified against the allowlist). */
  email: string;
}

export interface AdminRequest extends Request {
  admin?: AdminContext;
}

/** Routes marked @Public() skip the admin allowlist guard (e.g. health check). */
export const IS_PUBLIC = 'admin:isPublic';
export const Public = () => SetMetadata(IS_PUBLIC, true);
