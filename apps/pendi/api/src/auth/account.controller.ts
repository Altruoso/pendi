import {
  Body,
  Controller,
  HttpCode,
  HttpException,
  Inject,
  Post,
  Req,
} from '@nestjs/common';
import { fromNodeHeaders } from 'better-auth/node';
import type { Request } from 'express';
import { BETTER_AUTH, type AuthInstance } from './better-auth';

interface SetPasswordBody {
  newPassword?: unknown;
}

/**
 * Lets a signed-in user who has no password yet (e.g. they signed up with
 * Discord) set one, so they can also sign in with email + password. Backed by
 * Better Auth's server-only `setPassword`, which links a `credential` account
 * when none exists and refuses (`PASSWORD_ALREADY_SET`) when one already does.
 * It runs through Better Auth's sensitive-session middleware, so a stale
 * session is rejected (`SESSION_NOT_FRESH`) — the client surfaces that as
 * "sign in again". Works on web and native (no email round-trip).
 */
@Controller('account')
export class AccountController {
  constructor(@Inject(BETTER_AUTH) private readonly auth: AuthInstance) {}

  @Post('set-password')
  @HttpCode(200)
  async setPassword(
    @Body() body: SetPasswordBody,
    @Req() req: Request,
  ): Promise<{ status: true }> {
    const newPassword =
      typeof body?.newPassword === 'string' ? body.newPassword : '';
    try {
      await this.auth.api.setPassword({
        body: { newPassword },
        headers: fromNodeHeaders(req.headers),
      });
      return { status: true };
    } catch (e) {
      // Forward Better Auth's APIError (status + message) so the client can show
      // a precise reason (already set / session not fresh / unauthenticated).
      const err = e as {
        statusCode?: number;
        status?: number | string;
        body?: { message?: string; code?: string };
        message?: string;
      };
      const status =
        typeof err.statusCode === 'number'
          ? err.statusCode
          : typeof err.status === 'number'
            ? err.status
            : 400;
      throw new HttpException(
        {
          message: err.body?.message ?? err.message ?? 'Could not set password',
          code: err.body?.code,
        },
        status,
      );
    }
  }
}
