import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
  createParamDecorator,
} from '@nestjs/common';
import { fromNodeHeaders } from 'better-auth/node';
import type { Request } from 'express';
import { UserRepository } from '@pendi/data';
import { BETTER_AUTH, type AuthInstance } from './better-auth';

interface AuthedRequest extends Request {
  userId?: string;
}

/** Requires a valid Better Auth session (cookie or bearer token), and that the
 *  account isn't suspended. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(BETTER_AUTH) private readonly auth: AuthInstance,
    private readonly users: UserRepository,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const session = await this.auth.api.getSession({
      headers: fromNodeHeaders(req.headers),
    });
    if (!session?.user) throw new UnauthorizedException();
    // Suspended accounts are locked out of every domain endpoint. The code lets
    // the client show a clear "suspended" state and sign the user out.
    if (await this.users.isBanned(session.user.id)) {
      throw new ForbiddenException({
        code: 'ACCOUNT_SUSPENDED',
        message: 'Your account has been suspended.',
      });
    }
    req.userId = session.user.id;
    return true;
  }
}

/** Injects the authenticated user id (set by AuthGuard). */
export const CurrentUserId = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): string => {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    return req.userId ?? '';
  },
);
