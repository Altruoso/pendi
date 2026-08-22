/**
 * A deadline on Pendi answering at all — and deliberately not on how long it
 * then takes to speak.
 *
 * ── The failure this closes ─────────────────────────────────────────────────
 *
 * A slash command defers first ("Pendi is thinking…") and edits that
 * placeholder when the handler returns. `fetch` has no timeout of its own, so a
 * connection that is accepted and then never answered — an API mid-restart, a
 * dropped route, a socket a NAT quietly forgot — leaves the handler awaiting a
 * promise that will not settle in this lifetime. Nothing throws, so nothing
 * catches, so the placeholder stands until Discord expires it. From the
 * person's side that is indistinguishable from the bot ignoring them.
 *
 * A throw, by contrast, is answerable: `InteractionsService` replaces the
 * placeholder with a line that says it fell over. Turning silence into an error
 * is the whole job here.
 *
 * ── Why the clock stops at the headers ──────────────────────────────────────
 *
 * The obvious implementation — `AbortSignal.timeout(ms)` on every request — is
 * wrong for this client, and quietly so. `/pendi` streams its reply over SSE
 * and `subscribeUpdates` holds a connection open for as long as somebody is
 * watching a live card; both are `fetch` calls whose BODY is meant to last
 * minutes. A whole-request deadline would sever them mid-sentence, and the
 * damage would look like a flaky network rather than like this file.
 *
 * So the deadline covers the part every request shares: the wait for a
 * response. It is cleared the moment the headers land, which for a stream is
 * immediately — after that the body is unbounded, exactly as those two callers
 * need. What remains bounded is the case with no answer at all.
 *
 * A caller's own `signal` still works: both are honoured, so a live-card
 * watcher that stops watching still aborts its stream.
 */

/**
 * Long enough that a cold API doing real work is never cut off, short enough
 * that somebody watching a placeholder gets an answer while they still care.
 * The card mint is the slowest thing behind these commands — it renders a PNG —
 * and it is comfortably inside this.
 */
export const API_RESPONSE_DEADLINE_MS = 30_000;

export function withResponseDeadline(
  inner: typeof fetch,
  ms: number = API_RESPONSE_DEADLINE_MS,
): typeof fetch {
  return async (input, init) => {
    const deadline = new AbortController();
    const timer = setTimeout(() => {
      deadline.abort(
        new Error(`Pendi did not answer within ${Math.round(ms / 1000)}s`),
      );
    }, ms);
    try {
      return await inner(input, {
        ...init,
        // `any`, not a replacement: the caller's reason for stopping is as
        // valid as ours, and a stream that is no longer being watched must
        // still be able to close itself.
        signal: init?.signal
          ? AbortSignal.any([init.signal, deadline.signal])
          : deadline.signal,
      });
    } finally {
      // Headers are in (or the attempt failed): whatever the body does next is
      // not on this clock. This line is what makes streaming safe.
      clearTimeout(timer);
    }
  };
}
