import { trialWindow } from '@pendi/billing';
import { canonicalizeEmail } from '@pendi/data';

const WEEK = 7 * 86_400_000;
const opts = (nowMs: number) => ({ totalMs: WEEK, nowMs });
const daysAgo = (now: number, d: number) =>
  new Date(now - d * 86_400_000).toISOString();

describe('trialWindow (one 7-day window per identity)', () => {
  const now = Date.parse('2026-07-07T00:00:00.000Z');

  it('grants the full window to a first-ever identity (no row)', () => {
    const w = trialWindow(null, opts(now));
    expect(w.hasHistory).toBe(false);
    expect(w.startedAt).toBeUndefined();
    expect(w.endsAt).toBeUndefined();
    expect(w.remainingMs).toBe(WEEK);
    expect(w.abuseFlag).toBe(false);
  });

  it('anchors the window at trialStartedAt and counts down to startedAt + 7d', () => {
    const started = daysAgo(now, 3);
    const w = trialWindow(
      { trialStartedAt: started, incarnations: [], abuseFlag: false },
      opts(now),
    );
    expect(w.hasHistory).toBe(true);
    expect(w.startedAt).toBe(started);
    expect(w.endsAt).toBe(new Date(Date.parse(started) + WEEK).toISOString());
    expect(w.remainingMs).toBe(4 * 86_400_000);
  });

  it('is spent once startedAt + 7d has passed (no trial ever again)', () => {
    const w = trialWindow(
      { trialStartedAt: daysAgo(now, 30), incarnations: [], abuseFlag: false },
      opts(now),
    );
    expect(w.hasHistory).toBe(true);
    expect(w.remainingMs).toBe(0);
  });

  it('treats a legacy consumed row (bare consumedAt) as the window start — long spent', () => {
    const w = trialWindow(
      {
        incarnations: [],
        abuseFlag: false,
        consumedAt: '2020-01-01T00:00:00.000Z',
      },
      opts(now),
    );
    expect(w.hasHistory).toBe(true);
    expect(w.startedAt).toBe('2020-01-01T00:00:00.000Z');
    expect(w.remainingMs).toBe(0);
  });

  it('falls back to the EARLIEST legacy incarnation start (zero backfill)', () => {
    const w = trialWindow(
      {
        incarnations: [
          { trialStart: daysAgo(now, 2), trialEnd: null },
          { trialStart: daysAgo(now, 5), trialEnd: daysAgo(now, 4) },
        ],
        abuseFlag: false,
      },
      opts(now),
    );
    expect(w.hasHistory).toBe(true);
    expect(w.startedAt).toBe(daysAgo(now, 5));
    expect(w.remainingMs).toBe(2 * 86_400_000);
  });

  it('prefers trialStartedAt over consumedAt and incarnations', () => {
    const started = daysAgo(now, 1);
    const w = trialWindow(
      {
        trialStartedAt: started,
        incarnations: [{ trialStart: daysAgo(now, 6), trialEnd: null }],
        abuseFlag: false,
        consumedAt: daysAgo(now, 6),
      },
      opts(now),
    );
    expect(w.startedAt).toBe(started);
    expect(w.remainingMs).toBe(6 * 86_400_000);
  });

  it('fails CLOSED on a row whose only dates are unparsable (history, nothing left)', () => {
    const w = trialWindow(
      {
        incarnations: [{ trialStart: 'not-a-date', trialEnd: null }],
        abuseFlag: false,
        consumedAt: 'garbage',
      },
      opts(now),
    );
    expect(w.hasHistory).toBe(true);
    expect(w.remainingMs).toBe(0);
  });

  it('passes the abuse flag through (with and without history)', () => {
    const flagged = trialWindow(
      { incarnations: [], abuseFlag: true },
      opts(now),
    );
    expect(flagged.abuseFlag).toBe(true);
    // Abuse alone, with no stamp, is not history — the flag is what withholds.
    expect(flagged.hasHistory).toBe(false);
    expect(flagged.remainingMs).toBe(WEEK);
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
