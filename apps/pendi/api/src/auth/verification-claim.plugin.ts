import { createHash } from 'node:crypto';
import {
  createAuthEndpoint,
  createAuthMiddleware,
  isAPIError,
} from 'better-auth/api';
import { generateRandomString } from 'better-auth/crypto';
import type { BetterAuthPlugin } from 'better-auth';
import * as z from 'zod';

/**
 * Verification claim — the poll-safe bridge across the email-verification gap.
 *
 * A signup that establishes no session hands back a claim in the
 * {@link CLAIM_HEADER} response header, of which only sha256(claim) is
 * persisted. The client polls {@link REDEEM_PATH} while "check your inbox" is up
 * and gets `pending` (keep waiting), `verified` (a real session, in the same
 * shape the one-time-token handoff returns) or `expired` (stop polling and fall
 * back to verify-then-log-in).
 *
 * **The two obvious alternatives do not work**, so do not reach for them:
 * `getSession()` cannot mint a bearer outside a session-creating response, and
 * polling `signIn.email` re-sends a verification email on every blocked attempt
 * via `sendOnSignIn`, flooding the inbox.
 *
 * **No session without a proof of address ownership.** The endpoint gates on the
 * user row's `emailVerified`, which this plugin never writes; the two things in
 * Better Auth that do — consuming the emailed token, and OAuth linking against
 * an already-verified matching address — are both proofs of ownership.
 *
 * **No email enumeration, and the mint hook is what buys it.** The claim binds
 * to the user id **in the signup response**, never to a lookup by email: a
 * duplicate-email signup gets Better Auth's SYNTHETIC user id, so the claim
 * matches no row and answers `pending` then `expired`, exactly as a real signup
 * nobody clicked. Binding by email lookup would hand the caller a claim on
 * somebody else's account — an outright takeover. The indistinguishability is in
 * the RESPONSES, not in the timing: a real `findUserById` hits and a decoy's
 * misses, a sub-millisecond gap this storage layer offers no constant-time
 * access pattern to close. Not zero, so not claimed as zero.
 */

/** One inbox trip, not a standing credential. */
export const CLAIM_TTL_MS = 15 * 60 * 1000;

/** Response header carrying a freshly minted claim (mirrors `set-auth-token`). */
export const CLAIM_HEADER = 'set-verification-claim';

/** `verification.identifier` namespace for stored claim hashes. */
const IDENTIFIER_PREFIX = 'verification-claim:';

/**
 * Per-IP ceiling on redeem attempts, above the ~3/min a backed-off poll settles
 * at, with room for several people behind one NAT.
 *
 * **This enforces nothing on its own, and depends on two things wired in
 * better-auth.ts:** Better Auth's limiter being ENABLED (off outside production
 * unless `AUTH_RATE_LIMIT=true`), and `getIp` being able to read a client IP.
 * Its default `x-forwarded-for` is one Pendi's proxy does not set, so reading it
 * skips limiting ENTIRELY, and an inbound one is passed straight through —
 * attacker-controlled and rotatable per request. `ipAddressHeaders` is therefore
 * pinned to `x-real-ip`, which nginx overwrites from `$remote_addr` every hop.
 *
 * Per-IP plus shared exits (office NAT, CGNAT) means hitting it must never be
 * terminal: the poll treats 429 as "back off and keep waiting".
 */
export const REDEEM_RATE_LIMIT = { window: 60, max: 30 } as const;

/** The redeem path, relative to Better Auth's base path. */
export const REDEEM_PATH = '/verification-claim/redeem';

/** Claims are stored hashed, so a leaked verification table yields nothing. */
function hashClaim(claim: string): string {
  return createHash('sha256').update(claim).digest('hex');
}

/**
 * **`expiresAt` is NOT reliably a Date**, so it is normalized here. With a
 * secondary storage configured and `verification.storeInDatabase` unset,
 * `findVerificationValue` returns a bare `safeJSONParse` of the cached JSON and
 * `expiresAt` arrives as an ISO STRING — a naive `row.expiresAt < new Date()`
 * coerces it to NaN and is ALWAYS false, a check that silently does nothing.
 * Valkey's own EX hides the effect today; turning `storeInDatabase` on, or
 * swapping in a cache that does not carry the TTL, would lose expiry with
 * nothing failing.
 */
function hasLapsed(expiresAt: unknown): boolean {
  const ms = new Date(expiresAt as string | number | Date).getTime();
  // An unparseable expiry is treated as lapsed: fail closed, never open.
  return !Number.isFinite(ms) || ms < Date.now();
}

/**
 * The Surreal adapter is schemaless and selects `*`, so without this trim any
 * field an admin tool writes (today `banned`, tomorrow anything) rides along in
 * the response. Every other Better Auth route gets this from `parseUserOutput`.
 */
function publicUser(user: Record<string, unknown>): {
  id: string;
  email: string;
  name: string;
  image: string | null;
  emailVerified: boolean;
} {
  return {
    id: String(user.id),
    email: String(user.email ?? ''),
    name: String(user.name ?? ''),
    image: typeof user.image === 'string' ? user.image : null,
    emailVerified: user.emailVerified === true,
  };
}

function identifierFor(claim: string): string {
  return `${IDENTIFIER_PREFIX}${hashClaim(claim)}`;
}

/** What a poll can learn. `pending` and `expired` say nothing about any address. */
export type VerificationClaimStatus = 'pending' | 'verified' | 'expired';

// Returns the plugin literal (via `satisfies`, not an annotation) so Better
// Auth can infer `auth.api.redeemVerificationClaim` from the endpoint map — a
// `BetterAuthPlugin` return type would widen that away.
export function verificationClaim() {
  return {
    id: 'verification-claim',

    rateLimit: [
      {
        pathMatcher: (path) => path === REDEEM_PATH,
        window: REDEEM_RATE_LIMIT.window,
        max: REDEEM_RATE_LIMIT.max,
      },
    ],

    endpoints: {
      redeemVerificationClaim: createAuthEndpoint(
        REDEEM_PATH,
        {
          method: 'POST',
          body: z.object({ claim: z.string().min(1).max(256) }),
        },
        async (ctx) => {
          const identifier = identifierFor(ctx.body.claim);
          const adapter = ctx.context.internalAdapter;

          // Peek, don't consume — an honest client polls many times before the
          // user reaches their inbox. Only the verified branch consumes.
          const row = await adapter.findVerificationValue(identifier);
          if (!row || hasLapsed(row.expiresAt)) {
            return ctx.json({ status: 'expired' as const });
          }

          // A decoy claim resolves to no row at all. Answer exactly as for a
          // real claim whose owner has not clicked yet.
          const user = await adapter.findUserById(row.value).catch(() => null);
          if (!user?.emailVerified) {
            return ctx.json({ status: 'pending' as const });
          }

          // Atomic, so the winner of a race is the only caller that gets a
          // session and the claim is spent either way.
          const consumed = await adapter.consumeVerificationValue(identifier);
          if (!consumed) return ctx.json({ status: 'expired' as const });

          // Runs the configured database hooks, so a suspended account is
          // refused here exactly as on a normal sign-in.
          const session = await adapter.createSession(user.id, false);
          if (!session) return ctx.json({ status: 'expired' as const });

          return ctx.json({
            status: 'verified' as const,
            session: { token: session.token, expiresAt: session.expiresAt },
            user: publicUser(user as unknown as Record<string, unknown>),
          });
        },
      ),
    },

    hooks: {
      after: [
        {
          matcher: (ctx) => ctx.path === '/sign-up/email',
          handler: createAuthMiddleware(async (ctx) => {
            // A session already exists, so there is nothing to wait for.
            if (ctx.context.newSession) return;

            const returned = ctx.context.returned;
            // Failed signups surface as an APIError. Never mint against one.
            if (
              !returned ||
              typeof returned !== 'object' ||
              isAPIError(returned)
            )
              return;

            const payload = returned as {
              token?: unknown;
              user?: { id?: unknown };
            };
            // `token: null` is the signal that no session was established.
            if (payload.token) return;

            // The id in the RESPONSE, never a lookup by email — see the header
            // comment. Binding by lookup hands out claims on real accounts.
            const userId =
              typeof payload.user?.id === 'string' ? payload.user.id : null;
            if (!userId) return;

            const claim = generateRandomString(48, 'a-z', 'A-Z', '0-9');
            await ctx.context.internalAdapter.createVerificationValue({
              identifier: identifierFor(claim),
              value: userId,
              expiresAt: new Date(Date.now() + CLAIM_TTL_MS),
            });

            // Browsers hide non-safelisted response headers from cross-origin
            // JS unless they are exposed.
            const exposed =
              ctx.context.responseHeaders?.get(
                'access-control-expose-headers',
              ) || '';
            const names = new Set(
              exposed
                .split(',')
                .map((h) => h.trim())
                .filter(Boolean),
            );
            names.add(CLAIM_HEADER);
            ctx.setHeader(CLAIM_HEADER, claim);
            ctx.setHeader(
              'Access-Control-Expose-Headers',
              Array.from(names).join(', '),
            );
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;
}
