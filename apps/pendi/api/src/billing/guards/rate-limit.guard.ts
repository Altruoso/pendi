import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { EntitlementService } from '../entitlement.service';

/**
 * Per-minute burst cap + rolling token-budget enforcement for hosted-AI routes.
 * Runs AFTER `AiEntitledGuard`. Over budget → 429 `AI_QUOTA_EXCEEDED` (a warm
 * "limit reached, resets in N", never an upsell). A cache outage never blocks
 * (the burst counter fails open).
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
