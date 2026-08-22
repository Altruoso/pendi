import {
  createParamDecorator,
  ExecutionContext,
  InternalServerErrorException,
} from '@nestjs/common';
import type { AdminContext, AdminRequest } from '../common/admin-request';

export const CurrentAdmin = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AdminContext => {
    const req = ctx.switchToHttp().getRequest<AdminRequest>();
    // AdminGuard is default-deny on every non-public route and always sets
    // this, so a miss means the guard was bypassed. Fail loudly rather than
    // audit an empty actor.
    if (!req.admin) {
      throw new InternalServerErrorException(
        'Admin context missing — AdminGuard did not run',
      );
    }
    return req.admin;
  },
);
