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

/** Preserves the status AND the code, so the client can tell "session not
 *  fresh" from "already set" rather than showing one generic failure. */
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
 * Password and deletion for an account that signed up through OAuth and so has
 * no password to check. Both routes run under Better Auth's sensitive-session
 * middleware, so a stale session is refused rather than trusted, and neither
 * needs an email round-trip.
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
   * The typed phrase stands in for the password check an account with
   * credentials gets. It reuses `deleteUser`'s `beforeDelete` hook rather than
   * purging here, so the app-data purge runs exactly once however deletion was
   * reached.
   */
  @Post('delete')
  @HttpCode(200)
  async deleteAccount(
    @Body() body: DeleteAccountBody,
    @Req() req: Request,
  ): Promise<{ status: true }> {
    const headers = fromNodeHeaders(req.headers);
    // An account that HAS a password must use the password path: the typed
    // phrase may never bypass it. The client only calls this route for
    // passwordless users, which is exactly why the server checks too.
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
