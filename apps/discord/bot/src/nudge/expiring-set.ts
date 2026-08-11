// A set of strings that forget themselves, and that cannot grow without bound.
//
// Two things in the nudge path need exactly this and nothing more: the collapse
// tags already delivered, and the people Discord has told us it will not carry a
// message to. Both are suppression windows — "I have seen this recently" — and
// neither is state anybody may reason about, which is what keeps a bot with no
// database still a bot with no database.
//
// **Bounded twice, deliberately.** A TTL alone bounds nothing under load: ten
// minutes of a busy deployment's collapse tags is however many tags that
// deployment produces, and "however many" is not a number a long-running process
// should hold. So there is a hard entry cap as well, and the oldest goes when it
// is reached. The failure that causes is the mildest one available — a forgotten
// tag is one duplicate DM — and it is strictly better than the alternative,
// which is a slow leak in a process meant to run for months.

/** How the cap is enforced: `Map` preserves insertion order, so the first key is
 *  the oldest and re-adding moves a key to the end. */
export class ExpiringSet {
  private readonly entries = new Map<string, number>();

  constructor(
    private readonly ttlMs: number,
    private readonly maxEntries: number,
  ) {}

  /** Whether `key` was added inside the window. Expired entries are dropped as
   *  they are found, so a set nobody adds to still empties itself. */
  has(key: string, now: number = Date.now()): boolean {
    const expiresAt = this.entries.get(key);
    if (expiresAt === undefined) return false;
    if (expiresAt > now) return true;
    this.entries.delete(key);
    return false;
  }

  /** Remember `key` for the window, refreshing it if it was already here. */
  add(key: string, now: number = Date.now()): void {
    // Delete first so a refreshed key moves to the END of the insertion order —
    // otherwise it keeps its original position and the eviction below treats a
    // key just re-added as the oldest one present.
    this.entries.delete(key);
    this.entries.set(key, now + this.ttlMs);
    this.sweep(now);
  }

  /**
   * Forget `key` now, before its window is up.
   *
   * For the caller that claimed a key optimistically and then found the work did
   * not happen — a nudge whose tag is recorded before the send so two concurrent
   * deliveries cannot both pass, and which must be released when that send turns
   * out to have failed transiently. Without this, a claim is indistinguishable
   * from a delivery.
   */
  delete(key: string): void {
    this.entries.delete(key);
  }

  /** How many keys are held. For tests and for a log line. */
  get size(): number {
    return this.entries.size;
  }

  /** Drop what has lapsed, then the oldest until the cap is met. */
  private sweep(now: number): void {
    for (const [key, expiresAt] of this.entries) {
      if (expiresAt <= now) this.entries.delete(key);
    }
    // Expiry alone can leave the set over its cap when everything in it is
    // still live, which is precisely the busy case the cap exists for.
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      this.entries.delete(oldest.value);
    }
  }
}
