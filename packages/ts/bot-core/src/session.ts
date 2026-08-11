// Holding a minted session just long enough to be useful.
//
// Sessions are short-lived on purpose — fifteen minutes, so a stolen token is a
// fifteen-minute problem (docs/BOT.md § "Minting a session"). Re-minting on
// every keystroke would be correct and slow; holding one for hours would be
// fast and wrong. This cache is the middle: keep it while it is valid, refresh
// it a minute early, and drop it the moment the server disagrees.
//
// **What is cached is deliberately tiny: the token, the identity behind it, and
// the zone.** No to-dos, no trackers, no plan. Domain state cached in a bot is
// domain state that somebody has since changed on their phone, and a button
// acting on it writes the past back over the present. Buttons carry ids;
// handlers re-read.

import type { ChatPlatformKind } from "@pendi/types";
import type { LinkResolution, TokenBroker } from "./ports";

/** Re-mint this long before expiry rather than at it. A handler that starts
 *  with 3 seconds left would otherwise 401 halfway through its own work — and
 *  a 401 mid-mutation is precisely the thing we refuse to retry (below). */
export const REFRESH_MARGIN_MS = 60_000;

interface CacheEntry {
  token: string;
  expiresAtMs: number;
  /** Absent when the broker could not report one — see LinkResolution. */
  pendiUserId?: string;
  timezone?: string;
  /** Whether we've already mentioned falling back to UTC for this identity.
   *  Once is informative; every command is nagging. */
  mentionedZoneGuess: boolean;
}

function key(platform: ChatPlatformKind, platformUserId: string): string {
  return `${platform}:${platformUserId}`;
}

/**
 * Thrown when a handler's session lapses mid-flight.
 *
 * The pipeline turns this into a warm "try that again" and does NOT retry.
 * That restraint is the whole point: a handler can be between `logTracker` and
 * its reply when the token dies, and re-running it would log a second glass of
 * water the person never drank. Retrying is only safe for operations we KNOW
 * are idempotent, and the pipeline does not know that about an arbitrary
 * handler. So it asks. Asking costs a second; guessing costs their data.
 */
export class SessionLapsedError extends Error {
  constructor() {
    super("The minted session was rejected mid-handler");
    this.name = "SessionLapsedError";
  }
}

/** True for the responses that mean "this token is no good" — not for a 403,
 *  which means the token is fine and the ANSWER is no. */
export function isAuthLapse(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "status" in err &&
    (err as { status?: unknown }).status === 401
  );
}

/**
 * Per-identity session cache in front of a {@link TokenBroker}.
 *
 * In-memory and single-process, like the pending store — and for the same
 * reason it is fine: the worst case of a cold cache is one extra mint, which is
 * exactly what the broker is for.
 */
export class SessionCache {
  private readonly entries = new Map<string, CacheEntry>();
  /** One in-flight resolve per identity, so a burst of commands from the same
   *  person mints once rather than racing. */
  private readonly inflight = new Map<string, Promise<LinkResolution>>();

  constructor(
    private readonly broker: TokenBroker,
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * Resolve an identity, using the cached session while it is comfortably
   * valid.
   *
   * An unlinked answer is never cached: somebody who has just approved in
   * another tab should be linked on their very next command, and caching the
   * miss would make them wait out a TTL for something they already did.
   */
  async resolve(
    platform: ChatPlatformKind,
    platformUserId: string,
  ): Promise<LinkResolution> {
    const k = key(platform, platformUserId);
    const hit = this.entries.get(k);
    if (hit && hit.expiresAtMs - REFRESH_MARGIN_MS > this.now()) {
      return {
        linked: true,
        token: hit.token,
        ...(hit.pendiUserId ? { pendiUserId: hit.pendiUserId } : {}),
        expiresAt: new Date(hit.expiresAtMs).toISOString(),
        ...(hit.timezone ? { timezone: hit.timezone } : {}),
      };
    }

    const existing = this.inflight.get(k);
    if (existing) return existing;

    const p = (async () => {
      const res = await this.broker.resolve(platform, platformUserId);
      if (res.linked) {
        const expiresAtMs = Date.parse(res.expiresAt);
        this.entries.set(k, {
          token: res.token,
          // An unparseable expiry is treated as "expires now", so the next
          // command re-mints rather than holding a token of unknown age.
          expiresAtMs: Number.isFinite(expiresAtMs) ? expiresAtMs : this.now(),
          ...(res.pendiUserId ? { pendiUserId: res.pendiUserId } : {}),
          ...(res.timezone ? { timezone: res.timezone } : {}),
          mentionedZoneGuess: hit?.mentionedZoneGuess ?? false,
        });
      } else {
        this.entries.delete(k);
      }
      return res;
    })().finally(() => this.inflight.delete(k));

    this.inflight.set(k, p);
    return p;
  }

  /** The token a {@link PendiClient} should send right now, or undefined if we
   *  hold none. Synchronous because the client's token getter is. */
  currentToken(
    platform: ChatPlatformKind,
    platformUserId: string,
  ): string | undefined {
    return this.entries.get(key(platform, platformUserId))?.token;
  }

  /**
   * Forget this identity's session — called on a 401, so the next command mints
   * fresh instead of re-presenting a token the server has rejected.
   *
   * Tells the BROKER too. Clearing only this cache is enough for a broker that
   * mints per burst, and useless for one that caches a credential of its own:
   * the device-authorization broker would hand the same dead grant straight
   * back, and the person would get "we got signed out for a second" on every
   * command until the grant's own clock ran out — days later.
   */
  invalidate(platform: ChatPlatformKind, platformUserId: string): void {
    this.entries.delete(key(platform, platformUserId));
    // Fire-and-forget: the caller is mid-apology and has nothing useful to do
    // with a rejection from the eviction itself.
    void this.broker.invalidate?.(platform, platformUserId)?.catch(() => {});
  }

  /** True the first time only; flips the flag so the zone note is said once. */
  claimZoneGuessMention(
    platform: ChatPlatformKind,
    platformUserId: string,
  ): boolean {
    const entry = this.entries.get(key(platform, platformUserId));
    if (!entry || entry.mentionedZoneGuess) return false;
    entry.mentionedZoneGuess = true;
    return true;
  }

  /** Disconnect, and drop the cached session with it. */
  async unlink(
    platform: ChatPlatformKind,
    platformUserId: string,
  ): Promise<void> {
    await this.broker.unlink(platform, platformUserId);
    this.invalidate(platform, platformUserId);
  }
}
