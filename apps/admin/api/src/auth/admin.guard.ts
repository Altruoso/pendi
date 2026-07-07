import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { fromNodeHeaders } from 'better-auth/node';
import { IS_PUBLIC, type AdminRequest } from '../common/admin-request';
import { ADMIN_BETTER_AUTH, type AdminAuthInstance } from './better-auth';

/**
 * Default-deny gate for the whole admin API. A request must carry a valid
 * Better Auth session (bearer token minted by the normal Pendi login) AND the
 * session's email must be on the ADMIN_EMAILS allowlist. An empty/unset
 * allowlist denies everyone — the safe default for a god-mode tool.
 */
@Injectable()
export class AdminGuard implements CanActivate {
  private readonly logger = new Logger(AdminGuard.name);
  private readonly allow: ReadonlySet<string>;

  constructor(
    @Inject(ADMIN_BETTER_AUTH) private readonly auth: AdminAuthInstance,
    private readonly reflector: Reflector,
    config: ConfigService,
  ) {
    this.allow = new Set(
      (config.get<string>('ADMIN_EMAILS') ?? '')
        .split(',')
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean),
    );
    if (this.allow.size === 0) {
      this.logger.warn(
        'ADMIN_EMAILS is empty — every request will be denied. Set ADMIN_EMAILS to a comma-separated allowlist.',
      );
    }
  }

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    // This gate authorizes HTTP admins. RMQ event-bus handlers (@EventPattern)
    // run in a non-HTTP context with no request/headers to authorize — and are
    // reachable only from the internal broker, never an external caller — so let
    // them through rather than crashing on switchToHttp().
    if (ctx.getType() !== 'http') return true;

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (isPublic) return true;

    const req = ctx.switchToHttp().getRequest<AdminRequest>();
    const session = await this.auth.api.getSession({
      headers: fromNodeHeaders(req.headers),
    });
    if (!session?.user) throw new UnauthorizedException('Not signed in');

    const email = session.user.email?.toLowerCase();
    if (!email || !this.allow.has(email)) {
      throw new ForbiddenException('This account is not an admin');
    }
    req.admin = { userId: session.user.id, email };
    return true;
  }
}
