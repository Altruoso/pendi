import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { EntitlementService } from '@pendi/billing';

/**
 * Runs AFTER `AiEntitledGuard`, so somebody who IS entitled hears "limit
 * reached, resets in N" rather than an upsell. A cache outage fails open: the
 * burst counter must never block a paying user.
 */
@Injectable()
export class AiRateLimitGuard implements CanActivate {
  constructor(private readonly ent: EntitlementService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request & { userId?: string }>();
    const userId = req.userId;
    if (!userId) throw new UnauthorizedException();
    await this.ent.enforceRateLimit(userId); // throws 429 when over
    return true;
  }
}
