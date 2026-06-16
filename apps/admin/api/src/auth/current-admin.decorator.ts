import {
  createParamDecorator,
  ExecutionContext,
  InternalServerErrorException,
} from '@nestjs/common';
import type { AdminContext, AdminRequest } from '../common/admin-request';

/** Injects the authenticated admin (set by AdminGuard). */
export const CurrentAdmin = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AdminContext => {
    const req = ctx.switchToHttp().getRequest<AdminRequest>();
    // AdminGuard runs (default-deny) on every non-public route and always sets
    // req.admin. If it's missing the guard was bypassed — fail loudly rather
    // than silently audit an empty actor.
    if (!req.admin) {
      throw new InternalServerErrorException(
        'Admin context missing — AdminGuard did not run',
      );
    }
    return req.admin;
  },
);
