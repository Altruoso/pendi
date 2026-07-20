import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { bearer } from 'better-auth/plugins';
import {
  CLAIM_HEADER,
  CLAIM_TTL_MS,
  REDEEM_RATE_LIMIT,
  verificationClaim,
} from './verification-claim.plugin';

/**
 * The security contract of the verification claim, exercised against a real
 * Better Auth instance (memory adapter) rather than mocks — the properties that
 * matter here are properties of the *interaction* with Better Auth's sign-up
 * and verification routes, so stubbing those would test nothing.
 */

type Store = Record<string, unknown[]>;

function makeAuth(
  opts: { rateLimit?: boolean; requireEmailVerification?: boolean } = {},
) {
  // The memory adapter needs its tables to exist up front.
  const db: Store = {
    user: [],
    session: [],
    account: [],
    verification: [],
    rateLimit: [],
  };
  const sent: { email: string; token: string }[] = [];
  const auth = betterAuth({
    database: memoryAdapter(db),
    secret: 'test-secret-value-that-is-long-enough-for-hmac',
    baseURL: 'http://localhost:3000',
    basePath: '/api/auth',
    trustedOrigins: ['*'],
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: opts.requireEmailVerification ?? true,
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, token }) => {
        sent.push({ email: user.email, token });
      },
    },
    ...(opts.rateLimit
      ? { rateLimit: { enabled: true, storage: 'memory' as const } }
      : {}),
    plugins: [bearer(), verificationClaim()],
  });
  return { auth, db, sent };
}

/** Sign up and return the claim handed back in the response header. */
async function signUp(
  auth: ReturnType<typeof makeAuth>['auth'],
  email: string,
  password = 'correct-horse-battery-staple',
): Promise<{
  claim: string | null;
  body: { token: unknown; user: { id: string } };
}> {
  const res = await auth.api.signUpEmail({
    body: { name: 'Test Person', email, password },
    asResponse: true,
  });
  const body = (await res.json()) as { token: unknown; user: { id: string } };
  return { claim: res.headers.get(CLAIM_HEADER), body };
}

function redeem(auth: ReturnType<typeof makeAuth>['auth'], claim: string) {
  return auth.api.redeemVerificationClaim({ body: { claim } }) as Promise<{
    status: 'pending' | 'verified' | 'expired';
    session?: { token: string };
    user?: { id: string; email: string };
  }>;
}

describe('verification-claim plugin', () => {
  describe('minting', () => {
    it('issues a claim on a signup that establishes no session', async () => {
      const { auth } = makeAuth();
      const { claim, body } = await signUp(auth, 'newcomer@example.com');
      expect(body.token).toBeNull();
      expect(claim).toEqual(expect.any(String));
      expect(claim!.length).toBe(48);
    });

    it('issues no claim when signup already establishes a session', async () => {
      // Verification not required → Better Auth signs the user straight in, so
      // there is no gap to bridge and nothing to poll for.
      const { auth } = makeAuth({ requireEmailVerification: false });
      const { claim, body } = await signUp(auth, 'straight-in@example.com');
      expect(body.token).toEqual(expect.any(String));
      expect(claim).toBeNull();
    });

    it('mints claims that are unique per signup', async () => {
      const { auth } = makeAuth();
      const a = await signUp(auth, 'a@example.com');
      const b = await signUp(auth, 'b@example.com');
      expect(a.claim).not.toEqual(b.claim);
    });

    it('never stores the claim in redeemable form', async () => {
      const { auth, db } = makeAuth();
      const { claim } = await signUp(auth, 'hashed@example.com');
      const rows = JSON.stringify(db.verification ?? []);
      expect(rows).not.toContain(claim);
    });
  });

  describe('unverified addresses yield nothing', () => {
    it('answers pending while the address is unverified', async () => {
      const { auth } = makeAuth();
      const { claim } = await signUp(auth, 'waiting@example.com');
      const result = await redeem(auth, claim!);
      expect(result.status).toBe('pending');
      expect(result.session).toBeUndefined();
    });

    it('stays pending across repeated polls, and does not spend the claim', async () => {
      const { auth, sent } = makeAuth();
      const { claim } = await signUp(auth, 'patient@example.com');
      for (let i = 0; i < 5; i++) {
        expect((await redeem(auth, claim!)).status).toBe('pending');
      }
      // The whole point: polling must not re-trigger the verification email the
      // way a blocked signIn.email would (sendOnSignIn is deliberately still on).
      expect(sent).toHaveLength(1);
    });

    it('yields a session only after a real verification click', async () => {
      const { auth, sent } = makeAuth();
      const { claim } = await signUp(auth, 'clicker@example.com');
      expect((await redeem(auth, claim!)).status).toBe('pending');

      // The emailed token, consumed by Better Auth's own verify-email route —
      // the only thing in the system that sets `emailVerified`.
      await auth.api.verifyEmail({ query: { token: sent[0].token } });

      const result = await redeem(auth, claim!);
      expect(result.status).toBe('verified');
      expect(result.session?.token).toEqual(expect.any(String));
      expect(result.user?.email).toBe('clicker@example.com');
    });

    it('mints a session that really authenticates', async () => {
      const { auth, sent } = makeAuth();
      const { claim } = await signUp(auth, 'usable@example.com');
      await auth.api.verifyEmail({ query: { token: sent[0].token } });
      const result = await redeem(auth, claim!);

      const session = await auth.api.getSession({
        headers: new Headers({
          authorization: `Bearer ${result.session!.token}`,
        }),
      });
      expect(session?.user.email).toBe('usable@example.com');
    });
  });

  describe('single use', () => {
    it('refuses a second redemption of the same claim', async () => {
      const { auth, sent } = makeAuth();
      const { claim } = await signUp(auth, 'once@example.com');
      await auth.api.verifyEmail({ query: { token: sent[0].token } });

      expect((await redeem(auth, claim!)).status).toBe('verified');
      expect((await redeem(auth, claim!)).status).toBe('expired');
      expect((await redeem(auth, claim!)).status).toBe('expired');
    });

    it('hands a session to at most one caller under concurrent redemption', async () => {
      const { auth, sent } = makeAuth();
      const { claim } = await signUp(auth, 'race@example.com');
      await auth.api.verifyEmail({ query: { token: sent[0].token } });

      const results = await Promise.all(
        Array.from({ length: 8 }, () => redeem(auth, claim!)),
      );
      expect(results.filter((r) => r.status === 'verified')).toHaveLength(1);
    });
  });

  describe('expiry', () => {
    it('refuses a claim past its TTL', async () => {
      jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
      try {
        const { auth, sent } = makeAuth();
        const { claim } = await signUp(auth, 'lapsed@example.com');
        await auth.api.verifyEmail({ query: { token: sent[0].token } });

        jest.setSystemTime(Date.now() + CLAIM_TTL_MS + 1000);

        // Verified, but the claim itself is stale — no session.
        const result = await redeem(auth, claim!);
        expect(result.status).toBe('expired');
        expect(result.session).toBeUndefined();
      } finally {
        jest.useRealTimers();
      }
    });

    it('caps the claim lifetime well under a session lifetime', () => {
      expect(CLAIM_TTL_MS).toBeLessThanOrEqual(15 * 60 * 1000);
    });
  });

  describe('unguessability', () => {
    it('refuses an unknown claim', async () => {
      const { auth } = makeAuth();
      await signUp(auth, 'real@example.com');
      const result = await redeem(auth, 'a'.repeat(48));
      expect(result.status).toBe('expired');
      expect(result.session).toBeUndefined();
    });

    it('refuses a claim that is a near-miss of a live one', async () => {
      const { auth, sent } = makeAuth();
      const { claim } = await signUp(auth, 'nearmiss@example.com');
      await auth.api.verifyEmail({ query: { token: sent[0].token } });
      const tweaked = `${claim!.slice(0, -1)}${claim!.at(-1) === 'a' ? 'b' : 'a'}`;
      expect((await redeem(auth, tweaked)).status).toBe('expired');
    });
  });

  describe('no email enumeration', () => {
    it('takes no address as input', async () => {
      const { auth } = makeAuth();
      // The only accepted body field is the opaque claim; an address cannot be
      // asked about, so no answer can be about one.
      await expect(
        (
          auth.api.redeemVerificationClaim as unknown as (a: {
            body: Record<string, unknown>;
          }) => Promise<unknown>
        )({ body: { email: 'victim@example.com' } }),
      ).rejects.toBeDefined();
    });

    it('answers a duplicate signup identically to a fresh one', async () => {
      const { auth } = makeAuth();
      const fresh = await signUp(auth, 'occupied@example.com');
      // Someone else now signs up with the SAME address. Better Auth returns a
      // synthetic user (its anti-enumeration defense) and we mint against that
      // synthetic id, so the response is shaped identically...
      const dup = await signUp(
        auth,
        'occupied@example.com',
        'a-different-password',
      );
      expect(dup.body.token).toBeNull();
      expect(dup.claim).toEqual(expect.any(String));
      expect(dup.claim).not.toEqual(fresh.claim);
      expect(dup.body.user.id).not.toEqual(fresh.body.user.id);
    });

    it('never trades a duplicate-signup claim for the real account', async () => {
      // The takeover this design exists to prevent: bind by email lookup and the
      // duplicate signup would hand the caller a claim on somebody else's row.
      const { auth, sent } = makeAuth();
      const victim = await signUp(auth, 'victim@example.com');
      const attacker = await signUp(
        auth,
        'victim@example.com',
        'attacker-password',
      );

      // The victim verifies, as they would.
      await auth.api.verifyEmail({ query: { token: sent[0].token } });

      // The victim's own claim works.
      expect((await redeem(auth, victim.claim!)).status).toBe('verified');
      // The attacker's claim is inert, and says nothing that distinguishes
      // "this address exists" from "the owner hasn't clicked yet".
      expect((await redeem(auth, attacker.claim!)).status).toBe('pending');
    });

    it('keeps a duplicate-signup claim inert even against an already-verified account', async () => {
      const { auth, sent } = makeAuth();
      await signUp(auth, 'established@example.com');
      await auth.api.verifyEmail({ query: { token: sent[0].token } });

      // Signing up against a long-established, verified address must not mint
      // anything redeemable.
      const attacker = await signUp(
        auth,
        'established@example.com',
        'attacker-password',
      );
      expect((await redeem(auth, attacker.claim!)).status).toBe('pending');
    });
  });

  describe('rate limiting', () => {
    it('declares a bounded per-IP rule for the redeem path', () => {
      const rules = verificationClaim().rateLimit ?? [];
      const rule = rules.find((r) =>
        r.pathMatcher('/verification-claim/redeem'),
      );
      expect(rule).toBeDefined();
      expect(rule!.max).toBe(REDEEM_RATE_LIMIT.max);
      expect(rule!.window).toBe(REDEEM_RATE_LIMIT.window);
      // The rule must not accidentally blanket other auth routes.
      expect(rules.some((r) => r.pathMatcher('/sign-in/email'))).toBe(false);
    });

    it('rejects polling past the ceiling', async () => {
      const { auth } = makeAuth({ rateLimit: true });
      const { claim } = await signUp(auth, 'floody@example.com');

      const call = () =>
        auth.handler(
          new Request(
            'http://localhost:3000/api/auth/verification-claim/redeem',
            {
              method: 'POST',
              headers: {
                'content-type': 'application/json',
                'x-forwarded-for': '203.0.113.7',
              },
              body: JSON.stringify({ claim }),
            },
          ),
        );

      const statuses: number[] = [];
      for (let i = 0; i < REDEEM_RATE_LIMIT.max + 5; i++) {
        statuses.push((await call()).status);
      }
      expect(statuses.filter((s) => s === 429).length).toBeGreaterThan(0);
      expect(statuses.filter((s) => s === 200).length).toBeLessThanOrEqual(
        REDEEM_RATE_LIMIT.max,
      );
    });
  });
});
