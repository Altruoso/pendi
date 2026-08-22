import { SetMetadata } from '@nestjs/common';
import type { Request } from 'express';

/** Attached to the request by `AdminGuard`, so its presence IS the
 *  authorization check having passed. */
export interface AdminContext {
  userId: string;
  /** Lower-cased, and already verified against the allowlist. */
  email: string;
}

export interface AdminRequest extends Request {
  admin?: AdminContext;
}

/** A route marked `@Public()` SKIPS the admin allowlist guard entirely. */
export const IS_PUBLIC = 'admin:isPublic';
export const Public = () => SetMetadata(IS_PUBLIC, true);
