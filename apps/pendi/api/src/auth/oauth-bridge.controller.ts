import { Controller, Get, Inject, Query, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { fromNodeHeaders } from 'better-auth/node';
import type { AuthProviders } from '@pendi/types';
import type { Request, Response } from 'express';
import { BETTER_AUTH, type AuthInstance } from './better-auth';

/**
 * OAuth → bearer-token bridge. Pendi authenticates with bearer tokens, but
 * Better Auth's social flow finishes with a top-level 302 and a session COOKIE
 * on the API origin — a navigation the SPA's JS can never read a header from.
 * So `callbackURL` points here, on that same origin, and the token goes back in
 * the URL **fragment**: fragments are not sent to or logged by servers, and the
 * client strips it immediately.
 */
@Controller('oauth')
export class OAuthBridgeController {
  constructor(
    @Inject(BETTER_AUTH) private readonly auth: AuthInstance,
    private readonly config: ConfigService,
  ) {}

  /**
   * Defaults when the env var is unset OR EMPTY: prod compose forwards it as
   * `""`, which is not nullish, so a plain `?? default` would drop the native
   * scheme from the allowlist and bounce native sign-ins to the web app.
   */
  private nativeRedirect(): string {
    return (
      this.config.get<string>('OAUTH_NATIVE_REDIRECT')?.trim() ||
      'pendi://auth/callback'
    );
  }

  /** The ONLY targets a token may be bounced to. */
  private allowedRedirects(): Set<string> {
    const webTargets = [
      this.config.get<string>('PUBLIC_URL'),
      // A separate origin that signs in through this same backend.
      this.config.get<string>('ADMIN_WEB_URL'),
      ...(this.config.get<string>('CORS_ORIGIN')?.split(',') ?? []),
    ]
      .map((o) => o?.trim())
      .filter((o): o is string => !!o)
      .map((o) => `${o.replace(/\/+$/, '')}/auth/callback`);
    // Canonical both sides, so a query string (the native `?new=1` deep link) or
    // a trailing slash cannot break the match.
    const allowed = new Set<string>();
    for (const t of [...webTargets, this.nativeRedirect()]) {
      const c = this.canonical(t);
      if (c) allowed.add(c);
    }
    return allowed;
  }

  /** scheme://host/path only. */
  private canonical(raw: string): string | null {
    try {
      const u = new URL(raw);
      return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}`;
    } catch {
      return null;
    }
  }

  /** The session-token cookie value === the bearer token (see bearer plugin). */
  private sessionToken(cookieHeader: string | undefined): string | null {
    if (!cookieHeader) return null;
    for (const part of cookieHeader.split(';')) {
      const eq = part.indexOf('=');
      if (eq === -1) continue;
      const name = part.slice(0, eq).trim();
      if (name.toLowerCase().endsWith('session_token')) {
        const raw = part.slice(eq + 1).trim();
        try {
          return decodeURIComponent(raw);
        } catch {
          // No valid token, so the bridge redirects with an error rather than
          // 500-ing.
          return null;
        }
      }
    }
    return null;
  }

  /**
   * Public: the login pages call it before auth. Mirrors AuthModule's presence
   * checks, so an unconfigured provider's button never renders rather than
   * rendering and erroring on click.
   */
  @Get('providers')
  providers(): AuthProviders {
    const has = (idKey: string, secretKey: string): boolean =>
      !!this.config.get<string>(idKey) && !!this.config.get<string>(secretKey);
    const all = (...keys: string[]): boolean =>
      keys.every((k) => !!this.config.get<string>(k));
    return {
      discord: has('DISCORD_CLIENT_ID', 'DISCORD_CLIENT_SECRET'),
      google: has('GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'),
      github: has('GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET'),
      apple: all(
        'APPLE_CLIENT_ID',
        'APPLE_TEAM_ID',
        'APPLE_KEY_ID',
        'APPLE_PRIVATE_KEY',
      ),
      // The same expression AuthModule uses for `requireEmailVerification`.
      emailVerificationRequired:
        this.config.get<string>('REQUIRE_EMAIL_VERIFICATION') === 'true' ||
        this.config.get<string>('NODE_ENV') === 'production',
    };
  }

  @Get('bridge')
  async bridge(
    @Query('redirect') redirect: string | undefined,
    @Query('error') error: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const allowed = this.allowedRedirects();
    // Open-redirect guard: a tampered link falls back to an allowed target
    // rather than being honoured.
    const fallback = [...allowed].find((r) => r.startsWith('http')) ?? '/';
    const target =
      redirect && allowed.has(this.canonical(redirect) ?? '') ? redirect : null;
    const base = target ?? fallback;

    // Better Auth routes a failed flow here via `errorCallbackURL`; forwarding
    // its code lets the app say something precise instead of showing Better
    // Auth's own error page.
    if (error) {
      res.redirect(302, `${base}#error=${encodeURIComponent(error)}`);
      return;
    }

    // Confirm a real session exists for the cookie about to be handed back.
    const session = await this.auth.api
      .getSession({ headers: fromNodeHeaders(req.headers) })
      .catch(() => null);
    const token = session ? this.sessionToken(req.headers.cookie) : null;

    if (!token) {
      res.redirect(302, `${base}#error=oauth_failed`);
      return;
    }
    res.redirect(302, `${base}#token=${encodeURIComponent(token)}`);
  }
}
