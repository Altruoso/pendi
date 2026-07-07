import { computeTrialBudget } from '@pendi/billing';
import { canonicalizeEmail } from '@pendi/data';

const WEEK = 7 * 86_400_000;
const opts = (nowMs: number) => ({
  totalMs: WEEK,
  tokenBudget: 2_000_000,
  nowMs,
});

describe('computeTrialBudget', () => {
  const now = Date.parse('2026-07-07T00:00:00.000Z');

  it('grants the full budget to a first-ever identity (no row)', () => {
    const b = computeTrialBudget(null, opts(now));
    expect(b.hasHistory).toBe(false);
    expect(b.usedMs).toBe(0);
    expect(b.remainingMs).toBe(WEEK);
    expect(b.remainingTokens).toBe(2_000_000);
    expect(b.abuseFlag).toBe(false);
  });

  it('treats a legacy consumed row (no incarnations) as the FULL window used', () => {
    const b = computeTrialBudget(
      {
        incarnations: [],
        trialTokensUsed: 0,
        abuseFlag: false,
        consumedAt: '2020-01-01T00:00:00.000Z',
      },
      opts(now),
    );
    expect(b.hasHistory).toBe(true);
    expect(b.remainingMs).toBe(0);
  });

  it('counts an OPEN incarnation up to now (not past it)', () => {
    const start = new Date(now - 3 * 86_400_000).toISOString();
    const b = computeTrialBudget(
      {
        incarnations: [{ trialStart: start, trialEnd: null }],
        trialTokensUsed: 0,
        abuseFlag: false,
      },
      opts(now),
    );
    expect(b.usedMs).toBe(3 * 86_400_000);
    expect(b.remainingMs).toBe(WEEK - 3 * 86_400_000);
  });

  it('counts a CLOSED incarnation by its real window and SUMS across incarnations', () => {
    const b = computeTrialBudget(
      {
        incarnations: [
          {
            trialStart: new Date(now - 10 * 86_400_000).toISOString(),
            trialEnd: new Date(now - 8 * 86_400_000).toISOString(), // 2 days
          },
          {
            trialStart: new Date(now - 5 * 86_400_000).toISOString(),
            trialEnd: new Date(now - 2 * 86_400_000).toISOString(), // 3 days
          },
        ],
        trialTokensUsed: 500_000,
        abuseFlag: false,
      },
      opts(now),
    );
    expect(b.usedMs).toBe(5 * 86_400_000);
    expect(b.remainingMs).toBe(2 * 86_400_000);
    expect(b.remainingTokens).toBe(1_500_000);
  });

  it('exhausts on tokens even when time remains', () => {
    const b = computeTrialBudget(
      {
        incarnations: [
          {
            trialStart: new Date(now - 86_400_000).toISOString(),
            trialEnd: new Date(now).toISOString(),
          },
        ],
        trialTokensUsed: 2_000_000,
        abuseFlag: false,
      },
      opts(now),
    );
    expect(b.remainingMs).toBeGreaterThan(0);
    expect(b.remainingTokens).toBe(0);
  });

  it('clamps a malformed / future-start incarnation to zero (never negative)', () => {
    const b = computeTrialBudget(
      {
        incarnations: [
          {
            trialStart: new Date(now + 86_400_000).toISOString(),
            trialEnd: null,
          }, // starts in the future
          { trialStart: 'not-a-date', trialEnd: null },
        ],
        trialTokensUsed: 0,
        abuseFlag: false,
      },
      opts(now),
    );
    expect(b.usedMs).toBe(0);
    expect(b.remainingMs).toBe(WEEK);
  });

  it('passes the abuse flag through', () => {
    const b = computeTrialBudget(
      {
        incarnations: [],
        trialTokensUsed: 0,
        abuseFlag: true,
        consumedAt: undefined,
      },
      opts(now),
    );
    expect(b.abuseFlag).toBe(true);
    // abuse alone (no history) doesn't consume time
    expect(b.hasHistory).toBe(false);
  });
});

describe('canonicalizeEmail', () => {
  it('strips Gmail dots and folds googlemail into gmail', () => {
    expect(canonicalizeEmail('John.Doe@gmail.com')).toBe('johndoe@gmail.com');
    expect(canonicalizeEmail('j.o.h.n@googlemail.com')).toBe('john@gmail.com');
  });

  it('strips a +tag on every provider', () => {
    expect(canonicalizeEmail('john.doe+test@gmail.com')).toBe(
      'johndoe@gmail.com',
    );
    expect(canonicalizeEmail('alice+promo@fastmail.com')).toBe(
      'alice@fastmail.com',
    );
  });

  it('keeps dots on non-Gmail providers (they can be significant)', () => {
    expect(canonicalizeEmail('first.last@outlook.com')).toBe(
      'first.last@outlook.com',
    );
  });

  it('trims and lowercases', () => {
    expect(canonicalizeEmail('  Alice@Fastmail.COM ')).toBe(
      'alice@fastmail.com',
    );
  });

  it('collapses aliases of the same inbox to one identity', () => {
    const a = canonicalizeEmail('soham.jaiswal+a@gmail.com');
    const b = canonicalizeEmail('sohamjaiswal@googlemail.com');
    expect(a).toBe(b);
  });

  it('is idempotent', () => {
    const once = canonicalizeEmail('J.Doe+x@Gmail.com');
    expect(canonicalizeEmail(once)).toBe(once);
  });

  it('best-effort lowercases a malformed address (no @)', () => {
    expect(canonicalizeEmail('NotAnEmail')).toBe('notanemail');
  });
});
