import { Controller, Get, Inject, Query, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { fromNodeHeaders } from 'better-auth/node';
import type { AuthProviders } from '@pendi/types';
import type { Request, Response } from 'express';
import { BETTER_AUTH, type AuthInstance } from './better-auth';

/**
 * OAuth → bearer-token bridge.
 *
 * Pendi authenticates with bearer tokens, not cookies, but Better Auth's social
 * OAuth flow finishes with a top-level 302 to `callbackURL` and a session
 * *cookie* set on the API origin — a navigation the SPA's JS can never read a
 * header from. So we point the OAuth `callbackURL` at this endpoint (same API
 * origin → the fresh cookie rides along), read the session-token cookie (whose
 * value IS the bearer token Better Auth's bearer plugin would hand out), and
 * bounce the browser to the app's callback URL with the token in the URL
 * **fragment** (`#token=…`). Fragments aren't sent to / logged by servers, and
 * the client strips it immediately after reading.
 */
@Controller('oauth')
export class OAuthBridgeController {
  constructor(
    @Inject(BETTER_AUTH) private readonly auth: AuthInstance,
    private readonly config: ConfigService,
  ) {}

  /**
   * The native deep-link target. Defaults when the env var is unset OR empty:
   * prod compose forwards it as `""` when not configured, and `""` is not
   * nullish — so a plain `?? default` would leave the native scheme out of the
   * allowlist, and the bridge would bounce native sign-ins to the web app
   * instead of deep-linking back into the app. Trim + `||` covers both.
   */
  private nativeRedirect(): string {
    return (
      this.config.get<string>('OAUTH_NATIVE_REDIRECT')?.trim() ||
      'pendi://auth/callback'
    );
  }

  /** Web/native callback targets we're willing to bounce a token to. */
  private allowedRedirects(): Set<string> {
    const webTargets = [
      this.config.get<string>('PUBLIC_URL'),
      // The admin SPA is a separate origin that signs in through this same
      // backend, so its callback is a legitimate bounce target too.
      this.config.get<string>('ADMIN_WEB_URL'),
      ...(this.config.get<string>('CORS_ORIGIN')?.split(',') ?? []),
    ]
      .map((o) => o?.trim())
      .filter((o): o is string => !!o)
      .map((o) => `${o.replace(/\/+$/, '')}/auth/callback`);
    // Store canonical forms so the lookup (which canonicalizes the incoming
    // redirect) compares like with like — query strings (the native `?new=1`
    // deep link) and trailing slashes don't break the match.
    const allowed = new Set<string>();
    for (const t of [...webTargets, this.nativeRedirect()]) {
      const c = this.canonical(t);
      if (c) allowed.add(c);
    }
    return allowed;
  }

  /** Strip query + hash so we compare only scheme://host/path. */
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
          // Malformed percent-encoding → treat as no valid token (the bridge
          // then redirects with an error instead of 500-ing).
          return null;
        }
      }
    }
    return null;
  }

  /**
   * Which social providers are configured (public — the login/signup pages call
   * this before auth to decide which buttons to show). Mirrors the id+secret
   * presence checks in AuthModule, so an unconfigured provider's button never
   * renders instead of rendering and erroring on click.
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
      // Mirror the same expression AuthModule uses for requireEmailVerification,
      // so the client can show a verify-your-email nudge only when it applies.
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
    // Validate the redirect target up front (open-redirect guard). Fall back to
    // the first allowed web target so even a tampered link lands somewhere safe.
    const fallback = [...allowed].find((r) => r.startsWith('http')) ?? '/';
    const target =
      redirect && allowed.has(this.canonical(redirect) ?? '') ? redirect : null;
    const base = target ?? fallback;

    // Better Auth routes a failed OAuth flow here (via errorCallbackURL) with a
    // machine-readable `?error=` code; forward it in the fragment so the app can
    // show a precise message instead of Better Auth's default error page.
    if (error) {
      res.redirect(302, `${base}#error=${encodeURIComponent(error)}`);
      return;
    }

    // Confirm a real session exists for the cookie we're about to hand back.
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
