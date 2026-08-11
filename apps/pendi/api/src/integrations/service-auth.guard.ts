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

/** Constant-time string compare (avoids leaking the secret via timing) — the
 *  same helper the billing webhook uses on its own shared secret. */
function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

/**
 * The gate on `/integrations/service/*` — the three routes a bot calls with a
 * shared secret rather than as a person (docs/BOT.md § "Service auth").
 *
 * **Every refusal is a 404, and that is the whole design.** Not 401, not 403:
 * a deployment that has configured no bot does not HAVE these endpoints, and a
 * deployment that has must not confirm it to somebody guessing. The two
 * failures are therefore spelled identically —
 *
 *  - **no secret configured** → 404. Self-hosters get the safe default by doing
 *    nothing at all, and the surface cannot be probed for whether a bot exists.
 *  - **wrong secret** → 404, indistinguishable from the above. An attacker
 *    learns neither that the route is real nor that their guess was close.
 *
 * The comparison is constant-time for the usual reason, and the length check in
 * front of it leaks only the length — which `timingSafeEqual` requires and which
 * is not the secret.
 *
 * What passing this guard BUYS is deliberately small: the ability to ask for a
 * session on behalf of an identity that has ALREADY been approved by its owner.
 * It links no account, enumerates nobody, and reads no one's data — so a leaked
 * secret is bounded by the link table rather than by the user table.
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
