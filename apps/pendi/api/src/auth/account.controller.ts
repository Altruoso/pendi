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
import { DELETE_ACCOUNT_PHRASE } from '@pendi/types';
import { BETTER_AUTH, type AuthInstance } from './better-auth';

interface SetPasswordBody {
  newPassword?: unknown;
}

interface DeleteAccountBody {
  confirmation?: unknown;
}

/** Forward a Better Auth APIError as an HttpException, preserving status + code
 *  so the client can show a precise reason (already set / session not fresh /
 *  session expired / unauthenticated). */
function forwardAuthError(e: unknown, fallback: string): never {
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
      message: err.body?.message ?? err.message ?? fallback,
      code: err.body?.code,
    },
    status,
  );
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
      forwardAuthError(e, 'Could not set password');
    }
  }

  /**
   * Delete an OAuth-only (passwordless) account via a typed confirmation phrase
   * — the stand-in for the password check that accounts with a `credential`
   * provider use (those go through Better Auth's password path client-side).
   * Runs under Better Auth's sensitive-session middleware (fresh session
   * required) and reuses `deleteUser`'s `beforeDelete` hook, so the app-data
   * purge (PurgeService) runs exactly once; no email round-trip.
   */
  @Post('delete')
  @HttpCode(200)
  async deleteAccount(
    @Body() body: DeleteAccountBody,
    @Req() req: Request,
  ): Promise<{ status: true }> {
    const headers = fromNodeHeaders(req.headers);
    // Guard: accounts that HAVE a password must use the password path — never
    // let the typed phrase bypass it. (delete-account.svelte only calls this for
    // passwordless users, but enforce it server-side too.)
    const accounts = await this.auth.api.listUserAccounts({ headers });
    if (accounts.some((a) => a.providerId === 'credential')) {
      throw new HttpException(
        {
          message: 'Enter your password to delete this account.',
          code: 'PASSWORD_REQUIRED',
        },
        400,
      );
    }
    const confirmation =
      typeof body?.confirmation === 'string' ? body.confirmation.trim() : '';
    if (confirmation.toLowerCase() !== DELETE_ACCOUNT_PHRASE) {
      throw new HttpException(
        {
          message: `Type "${DELETE_ACCOUNT_PHRASE}" to confirm.`,
          code: 'CONFIRMATION_REQUIRED',
        },
        400,
      );
    }
    try {
      await this.auth.api.deleteUser({ body: {}, headers });
      return { status: true };
    } catch (e) {
      forwardAuthError(e, 'Could not delete account');
    }
  }
}
