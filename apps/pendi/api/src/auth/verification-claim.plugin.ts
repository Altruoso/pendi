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
 * ## The problem
 *
 * Onboarding is build-first: a guest walks all four acts and only then makes an
 * account. In production `requireEmailVerification` is on, so that signup
 * creates NO session — the guest is parked on "check your inbox" and, with the
 * client being bearer-only, has no way back in. The verification click sets a
 * *cookie* session on the API origin that the SPA can never read, so the flow
 * used to end with "verify, then go and log in": three context switches and a
 * re-auth at the moment of peak commitment.
 *
 * Two earlier ideas were dead ends. Polling `getSession()` can't work (a bearer
 * is only ever minted on a session-creating response). Polling `signIn.email`
 * with held credentials would work mechanically, but `sendOnSignIn` re-sends a
 * verification email on every blocked attempt, so polling would flood the inbox.
 *
 * ## The mechanism
 *
 * A signup that establishes no session hands back a **claim**: 48 random chars,
 * delivered in the `set-verification-claim` response header (the same channel
 * the bearer and one-time-token plugins use for their own secrets, so no
 * response-body surgery). Only sha256(claim) is persisted — as an ordinary
 * short-lived `verification` row whose value is the signed-up user's id.
 *
 * The client polls `POST /verification-claim/redeem` with that claim while the
 * "check your inbox" screen is up. The endpoint answers:
 *
 * - `pending`  — the claim is live, the address isn't verified yet. Keep waiting.
 * - `verified` — the address is verified: the claim is atomically consumed and a
 *                real session is minted, returned exactly like the one-time-token
 *                handoff so the client adopts a normal bearer.
 * - `expired`  — the claim is unknown, lapsed, or already spent. Stop polling and
 *                fall back to the manual "verify, then log in" path.
 *
 * ## Why this doesn't weaken anything
 *
 * - **No session without a real verification click.** The endpoint gates on the
 *   user row's `emailVerified`, which only Better Auth's own `/verify-email`
 *   sets, and only by consuming the token that was emailed. This plugin never
 *   writes that flag. `sendOnSignIn` and `requireEmailVerification` are untouched.
 * - **No email enumeration.** The redeem endpoint takes an opaque claim and
 *   nothing else — no address is ever an input, so no answer can be *about* an
 *   address. Crucially, the mint hook binds the claim to the user id **in the
 *   signup response**, never to a lookup by email. When someone signs up with an
 *   address that already exists, Better Auth deliberately returns a *synthetic*
 *   user with a freshly generated id (its own anti-enumeration defense); a claim
 *   minted against that id therefore matches no row and answers `pending`
 *   forever, then `expired` — indistinguishable from a real signup whose owner
 *   never clicked. Binding by email lookup instead would have handed the caller
 *   a claim on somebody else's account: an outright takeover.
 * - **Unguessable and unreusable.** 48 chars of `a-zA-Z0-9` is ~285 bits;
 *   redemption goes through `consumeVerificationValue`, which is atomic and
 *   single-use, so exactly one caller can ever trade a claim for a session.
 * - **Short-lived.** {@link CLAIM_TTL_MS} — long enough to walk to an inbox, far
 *   too short to sit around as a credential.
 * - **Rate limited.** See {@link REDEEM_RATE_LIMIT} below.
 * - **Hashed at rest.** Only sha256(claim) is stored, so the verification table
 *   never holds anything redeemable.
 *
 * The claim is strictly weaker than the bearer it can become: it grants nothing
 * until the address is verified, dies in {@link CLAIM_TTL_MS}, and works once.
 */

/** How long a claim stays redeemable. One inbox trip, not a standing credential. */
export const CLAIM_TTL_MS = 15 * 60 * 1000;

/** Response header carrying a freshly minted claim (mirrors `set-auth-token`). */
export const CLAIM_HEADER = 'set-verification-claim';

/** `verification.identifier` namespace for stored claim hashes. */
const IDENTIFIER_PREFIX = 'verification-claim:';

/**
 * Per-IP ceiling on redeem attempts. The client polls with backoff and settles
 * at roughly 3 requests a minute, so this leaves room for several people
 * signing up behind one NAT while still bounding abuse. Brute force is already
 * hopeless against a 285-bit claim; this is depth, plus a cap on noise.
 */
export const REDEEM_RATE_LIMIT = { window: 60, max: 30 } as const;

/** The redeem path, relative to Better Auth's base path. */
export const REDEEM_PATH = '/verification-claim/redeem';

/** Claims are stored hashed, so a leaked verification table yields nothing. */
function hashClaim(claim: string): string {
  return createHash('sha256').update(claim).digest('hex');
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

          // Peek, don't consume: an honest client polls this many times before
          // the user gets to their inbox, and consuming on the first poll would
          // destroy the claim. Only the verified branch below consumes.
          const row = await adapter.findVerificationValue(identifier);
          if (!row || row.expiresAt < new Date()) {
            return ctx.json({ status: 'expired' as const });
          }

          // A decoy claim (minted for the synthetic user of a duplicate-email
          // signup) resolves to no row at all. Treat a lookup failure the same
          // as "not verified yet" so the two are indistinguishable.
          const user = await adapter.findUserById(row.value).catch(() => null);
          if (!user?.emailVerified) {
            return ctx.json({ status: 'pending' as const });
          }

          // Verified. Consume atomically — the winner of any race is the only
          // caller that gets a session, and the claim is spent either way.
          const consumed = await adapter.consumeVerificationValue(identifier);
          if (!consumed) return ctx.json({ status: 'expired' as const });

          // `createSession` runs the configured database hooks, so a suspended
          // account is refused here exactly as it is on a normal sign-in.
          const session = await adapter.createSession(user.id, false);
          if (!session) return ctx.json({ status: 'expired' as const });

          // Same shape the one-time-token handoff returns, so the client adopts
          // the bearer through the path it already has.
          return ctx.json({
            status: 'verified' as const,
            session,
            user,
          });
        },
      ),
    },

    hooks: {
      after: [
        {
          matcher: (ctx) => ctx.path === '/sign-up/email',
          handler: createAuthMiddleware(async (ctx) => {
            // A session already exists (verification not required here) — there
            // is nothing to wait for, so there is nothing to claim.
            if (ctx.context.newSession) return;

            const returned = ctx.context.returned;
            // Failed signups (rejected password, untrusted email, …) surface as
            // an APIError. Never mint against one.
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
            // `token: null` is the signal that no session was established. If a
            // token IS present the caller is already signed in.
            if (payload.token) return;

            // Bind to the id in the RESPONSE, never to a lookup by email: for a
            // duplicate-email signup this is Better Auth's synthetic id, which
            // yields a permanently inert claim instead of a claim on the real
            // account. See the header comment.
            const userId =
              typeof payload.user?.id === 'string' ? payload.user.id : null;
            if (!userId) return;

            const claim = generateRandomString(48, 'a-z', 'A-Z', '0-9');
            await ctx.context.internalAdapter.createVerificationValue({
              identifier: identifierFor(claim),
              value: userId,
              expiresAt: new Date(Date.now() + CLAIM_TTL_MS),
            });

            // Browsers hide non-safelisted response headers from cross-origin JS
            // unless they're exposed, exactly as the bearer plugin does for
            // `set-auth-token`.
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
