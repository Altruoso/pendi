import {
  type CanActivate,
  type ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { AI_ENTITLEMENT_REQUIRED } from '../billing.constants';
import { EntitlementService } from '../entitlement.service';

/**
 * Gate a hosted-AI route on the user being AI-entitled. MUST be listed AFTER
 * the controller's `AuthGuard` (which sets `req.userId`). Not entitled → 402
 * with a code the client maps to an upsell CTA (not a raw "unavailable").
 *
 * BYOK / on-device never reach the hosted controllers, so this only ever gates
 * Pendi-hosted AI — local mode is exempt by construction.
 */
@Injectable()
export class AiEntitledGuard implements CanActivate {
  constructor(private readonly ent: EntitlementService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request & { userId?: string }>();
    const userId = req.userId;
    if (!userId) throw new UnauthorizedException();
    if (await this.ent.isAiEntitled(userId)) return true;
    throw new HttpException(
      {
        code: AI_ENTITLEMENT_REQUIRED,
        message: 'Pendi AI requires an active subscription.',
      },
      HttpStatus.PAYMENT_REQUIRED,
    );
  }
}
