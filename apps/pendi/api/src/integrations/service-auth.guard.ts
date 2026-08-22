import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';

/** The header a bot sends its shared secret in (docs/BOT.md). */
export const INTEGRATION_SECRET_HEADER = 'x-integration-secret';

/** The env var holding it. Absent = this deployment runs no bot. */
export const INTEGRATION_SECRET_ENV = 'INTEGRATION_SERVICE_SECRET';

/** Constant-time compare. The length check in front of it leaks only the
 *  length, which `timingSafeEqual` requires and which is not the secret. */
function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

/**
 * The gate on `/integrations/service/*` — the routes a bot calls with a shared
 * secret rather than as a person (docs/BOT.md § "Service auth").
 *
 * **Every refusal is a 404, and that is the whole design.** "No secret
 * configured" and "wrong secret" are spelled identically, so the surface cannot
 * be probed for whether a bot exists and a guess is never told it was close —
 * and a self-hoster gets the safe default by doing nothing at all.
 *
 * What passing BUYS is deliberately small: a session for an identity its owner
 * has ALREADY approved. It links no account, enumerates nobody and reads no
 * one's data, so a leaked secret is bounded by the link table rather than the
 * user table.
 */
@Injectable()
export class ServiceAuthGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(ctx: ExecutionContext): boolean {
    const secret = this.config.get<string>(INTEGRATION_SECRET_ENV);
    const sent = ctx.switchToHttp().getRequest<Request>().headers[
      INTEGRATION_SECRET_HEADER
    ];
    const presented = typeof sent === 'string' ? sent : '';
    if (!secret || !safeEqual(presented, secret)) {
      throw new NotFoundException();
    }
    return true;
  }
}
