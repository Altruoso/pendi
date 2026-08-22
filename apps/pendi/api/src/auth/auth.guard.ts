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

/** A valid session, by cookie or bearer token, on an account that is not
 *  suspended. */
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
    // The code, not just the 403, is what lets the client show a "suspended"
    // state and sign the user out rather than retrying forever.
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

/** `''` when AuthGuard did not run, so an UNGUARDED controller may never read
 *  this as an identity. */
export const CurrentUserId = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): string => {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    return req.userId ?? '';
  },
);
