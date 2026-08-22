import {
  type CanActivate,
  type ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { AI_ENTITLEMENT_REQUIRED, EntitlementService } from '@pendi/billing';

/**
 * MUST be listed AFTER the controller's `AuthGuard`, which is what sets
 * `req.userId`. A 402 with a code, never a raw "unavailable", so the client can
 * offer the upsell rather than reporting a fault.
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
