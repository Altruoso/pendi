import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { bearer } from 'better-auth/plugins';
import type { MailMessage } from '../mail/mail.interface';
import {
  NOTICE_COOLDOWN_MS,
  duplicateSignupNotice,
} from './duplicate-signup-notice.plugin';

/**
 * Exercised against a REAL Better Auth instance, because the behaviour under
 * test is the interaction with its sign-up route: a duplicate signup keeps
 * returning the synthetic, indistinguishable response while an email
 * nonetheless reaches the address owner.
 */

type Store = Record<string, unknown[]>;

function makeAuth() {
  const db: Store = {
    user: [],
    session: [],
    account: [],
    verification: [],
    rateLimit: [],
  };
  /** Verification links Better Auth sends for genuinely new addresses. */
  const verifications: { email: string }[] = [];
  /** Notices this plugin sends to existing owners. */
  const notices: MailMessage[] = [];
  const errors: unknown[] = [];
  let failSend = false;

  const auth = betterAuth({
    database: memoryAdapter(db),
    secret: 'test-secret-value-that-is-long-enough-for-hmac',
    baseURL: 'http://localhost:3000',
    basePath: '/api/auth',
    trustedOrigins: ['*'],
    emailAndPassword: { enabled: true, requireEmailVerification: true },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      sendVerificationEmail: async ({ user }) => {
        verifications.push({ email: user.email });
      },
    },
    plugins: [
      bearer(),
      duplicateSignupNotice({
        mail: {
          kind: 'test',
          send: async (message) => {
            if (failSend) throw new Error('smtp down');
            notices.push(message);
          },
        },
        webURL: 'https://app.example.com',
        onError: (err) => errors.push(err),
      }),
    ],
  });
  return {
    auth,
    db,
    verifications,
    notices,
    errors,
    setFailSend: (v: boolean) => {
      failSend = v;
    },
  };
}

async function signUp(
  auth: ReturnType<typeof makeAuth>['auth'],
  email: string,
  name = 'Test Person',
) {
  const res = await auth.api.signUpEmail({
    body: { name, email, password: 'correct-horse-battery-staple' },
    asResponse: true,
  });
  return {
    status: res.status,
    body: (await res.json()) as { token: unknown; user: { id: string } },
  };
}

/** The send is intentionally not awaited, so let the microtask queue drain. */
const settle = () => new Promise((r) => setTimeout(r, 0));

describe('duplicate-signup-notice plugin', () => {
  describe('the returning owner gets told', () => {
    it('mails the existing address when signup reuses it', async () => {
      const h = makeAuth();
      await signUp(h.auth, 'returning@example.com', 'Original Name');
      await settle();
      h.notices.length = 0;

      await signUp(h.auth, 'returning@example.com', 'Whoever Retyped It');
      await settle();

      expect(h.notices).toHaveLength(1);
      expect(h.notices[0].to).toBe('returning@example.com');
      expect(h.notices[0].subject).toMatch(/already have a Pendi account/i);
      // It must carry the way back in, not just the bad news.
      expect(h.notices[0].html).toContain('https://app.example.com/login');
    });

    it('greets the account owner, never the name the retyper supplied', async () => {
      const h = makeAuth();
      await signUp(h.auth, 'returning@example.com', 'Original Name');
      await settle();

      await signUp(h.auth, 'returning@example.com', 'Impersonator');
      await settle();

      expect(h.notices[0].html).toContain('Original Name');
      expect(h.notices[0].html).not.toContain('Impersonator');
    });

    it('greets a name made of markup as TEXT', async () => {
      const noticeFor = async (name: string) => {
        const h = makeAuth();
        await signUp(h.auth, 'returning@example.com', name);
        await settle();
        h.notices.length = 0;
        await signUp(h.auth, 'returning@example.com');
        await settle();
        return h.notices[0].html;
      };
      const tags = (html: string) => html.match(/<\/?[a-z][^>]*>/gi) ?? [];

      const hostile = await noticeFor('<img src=x onerror="alert(1)">');
      // The notice draws the tags it writes and not one more, whatever the name
      // says — and still greets the owner by the name they chose.
      expect(tags(hostile)).toEqual(tags(await noticeFor('Original Name')));
      expect(hostile).toContain(
        'Hi &lt;img src=x onerror=&quot;alert(1)&quot;&gt;,',
      );
    });

    it('sends nothing extra for a genuinely new address', async () => {
      const h = makeAuth();
      await signUp(h.auth, 'newcomer@example.com');
      await settle();

      expect(h.notices).toHaveLength(0);
      // The real verification link still goes out, untouched.
      expect(h.verifications).toEqual([{ email: 'newcomer@example.com' }]);
    });
  });

  describe('no enumeration oracle', () => {
    it('returns the same status and response shape as a fresh signup', async () => {
      const h = makeAuth();
      const fresh = await signUp(h.auth, 'first@example.com');
      await settle();
      const duplicate = await signUp(h.auth, 'first@example.com');
      await settle();

      expect(duplicate.status).toBe(fresh.status);
      expect(Object.keys(duplicate.body).sort()).toEqual(
        Object.keys(fresh.body).sort(),
      );
      expect(duplicate.body.token).toBe(fresh.body.token);
      // Better Auth's synthetic user takes a fresh id, so nothing correlates
      // back to the real account, and the plugin must not disturb that.
      expect(duplicate.body.user.id).not.toBe(fresh.body.user.id);
    });

    it('creates no second account', async () => {
      const h = makeAuth();
      await signUp(h.auth, 'once@example.com');
      await settle();
      await signUp(h.auth, 'once@example.com');
      await settle();

      expect(
        (h.db.user as { email: string }[]).filter(
          (u) => u.email === 'once@example.com',
        ),
      ).toHaveLength(1);
    });

    it('keeps the response identical even when the mailer throws', async () => {
      const h = makeAuth();
      const fresh = await signUp(h.auth, 'flaky@example.com');
      await settle();

      h.setFailSend(true);
      const duplicate = await signUp(h.auth, 'flaky@example.com');
      await settle();

      expect(duplicate.status).toBe(fresh.status);
      expect(duplicate.body.token).toBeNull();
      // Swallowed, not surfaced: a mail outage must not become the signal the
      // response refuses to give.
      expect(h.errors).toHaveLength(1);
    });
  });

  describe('not a mail bomb', () => {
    it('sends at most one notice per address per cooldown', async () => {
      const h = makeAuth();
      await signUp(h.auth, 'target@example.com');
      await settle();
      h.notices.length = 0;

      for (let i = 0; i < 5; i++) {
        await signUp(h.auth, 'target@example.com');
        await settle();
      }

      expect(h.notices).toHaveLength(1);
    });

    it('sends again once the cooldown has lapsed', async () => {
      const h = makeAuth();
      await signUp(h.auth, 'target@example.com');
      await settle();
      await signUp(h.auth, 'target@example.com');
      await settle();
      h.notices.length = 0;

      // Age the MARKER rather than the clock: it is the mechanism, and what the
      // next attempt actually reads.
      for (const row of h.db.verification as {
        identifier: string;
        expiresAt: Date;
      }[]) {
        if (row.identifier.startsWith('duplicate-signup-notice:')) {
          row.expiresAt = new Date(Date.now() - 1);
        }
      }

      await signUp(h.auth, 'target@example.com');
      await settle();
      expect(h.notices).toHaveLength(1);
    });

    it('stores the address only as a hash', async () => {
      const h = makeAuth();
      await signUp(h.auth, 'private@example.com');
      await settle();
      await signUp(h.auth, 'private@example.com');
      await settle();

      const markers = (h.db.verification as { identifier: string }[]).filter(
        (r) => r.identifier.startsWith('duplicate-signup-notice:'),
      );
      expect(markers).toHaveLength(1);
      expect(markers[0].identifier).not.toContain('private@example.com');
      expect(markers[0].identifier).toMatch(
        /^duplicate-signup-notice:[0-9a-f]{64}$/,
      );
    });

    it('treats addresses case- and whitespace-insensitively', async () => {
      const h = makeAuth();
      await signUp(h.auth, 'Mixed@Example.com');
      await settle();
      h.notices.length = 0;

      // Same mailbox, different spelling: it must hit the same cooldown, or the
      // cap is bypassed by varying the case.
      await signUp(h.auth, 'Mixed@Example.com');
      await settle();
      await signUp(h.auth, '  mixed@example.com  ');
      await settle();

      expect(h.notices).toHaveLength(1);
    });
  });

  it('exposes a cooldown long enough to be a real cap', () => {
    expect(NOTICE_COOLDOWN_MS).toBeGreaterThanOrEqual(10 * 60 * 1000);
  });
});
