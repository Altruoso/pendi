import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { AdminContext, AdminRequest } from '../common/admin-request';

/** Injects the authenticated admin (set by AdminGuard). */
export const CurrentAdmin = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AdminContext => {
    const req = ctx.switchToHttp().getRequest<AdminRequest>();
    return req.admin ?? { userId: '', email: '' };
  },
);
