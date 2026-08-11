// Turning a token stream into a message somebody can read.
//
// `chatStream` yields text deltas as fast as the model produces them — often
// several a second. Forwarding each one to `reply.update` would rate-limit the
// bot off most platforms within a sentence, and would look worse than it costs:
// a message that reflows twenty times a second is harder to read than one that
// updates once a second.
//
// So updates are coalesced. The rule is deliberately simple, because a clever
// one would be untestable: **at most one flush per interval, plus an immediate
// flush at a moment that matters.** The moments that matter are a finished tool
// (the card just changed shape) and the end of the turn (this is the answer).
// Everything else can wait up to a second.

/** Platforms rate-limit message edits; one a second is comfortable everywhere
 *  and still feels live. */
export const FLUSH_INTERVAL_MS = 1000;

/**
 * A coalescing gate around one callback.
 *
 * Holds the newest value and emits it no more often than the interval, except
 * when told to flush now. The pending value is always the LATEST — an
 * intermediate frame that was never sent is not a loss, because each frame is a
 * complete rendering of the turn so far rather than a diff.
 */
export class UpdateThrottle<T> {
  private pending: T | undefined;
  private hasPending = false;
  /** Negative infinity, not 0, so the FIRST frame always goes out immediately.
   *  Starting at 0 makes the opening "Thinking…" wait out a full interval on
   *  any clock that begins near zero — which is every injected test clock, and
   *  a real one during the first second after an epoch-based reset. The first
   *  frame is the one the person is staring at an empty message waiting for. */
  private lastFlushMs = Number.NEGATIVE_INFINITY;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Serialises emissions: without it a slow platform call and a timer firing
   *  can interleave and deliver an older frame after a newer one. */
  private chain: Promise<void> = Promise.resolve();

  constructor(
    private readonly emit: (value: T) => Promise<void>,
    private readonly intervalMs: number = FLUSH_INTERVAL_MS,
    private readonly now: () => number = Date.now,
  ) {}

  /** Offer a new frame. Sends it if the interval has elapsed, otherwise holds
   *  it and schedules the send. */
  push(value: T): void {
    this.pending = value;
    this.hasPending = true;
    const since = this.now() - this.lastFlushMs;
    if (since >= this.intervalMs) {
      this.flushNow();
      return;
    }
    if (!this.timer) {
      this.timer = setTimeout(() => {
        this.timer = undefined;
        if (this.hasPending) this.flushNow();
      }, this.intervalMs - since);
    }
  }

  /** Send the held frame immediately, if there is one. */
  flushNow(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    if (!this.hasPending) return;
    const value = this.pending as T;
    this.hasPending = false;
    this.lastFlushMs = this.now();
    this.chain = this.chain
      .then(() => this.emit(value))
      .catch(() => {
        // A dropped intermediate frame is not worth failing a turn over: the
        // final `finish` carries the same content, and it is the one that has to
        // land. Swallowing here keeps a transient edit failure from aborting a
        // reply the person is waiting on.
      });
  }

  /** Stop the timer and wait for everything already emitted to settle. Called
   *  before the terminal `finish`, so the last update can never overtake it. */
  async settle(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    this.hasPending = false;
    await this.chain;
  }
}
