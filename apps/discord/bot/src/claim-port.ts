/**
 * Take the HTTP port, waiting out a predecessor that has not finished letting go.
 *
 * ── Why a bind is retried at all ────────────────────────────────────────────
 *
 * Two processes overlap by design every time this bot restarts. Shutdown is
 * graceful — `enableShutdownHooks` closes the gateway socket so Discord is not
 * left holding a session (see `DiscordClientProvider.onModuleDestroy`), which
 * takes a few hundred milliseconds — and nothing makes the replacement wait for
 * it. `nest start --watch` respawns on the rebuild, not on the old process's
 * exit, so in development the overlap happens on EVERY edit; a rolling restart
 * that reuses a host port has the same shape in production.
 *
 * Without a retry the replacement dies on `EADDRINUSE` half a second before the
 * port frees, and in a watch loop nothing tries again until the next keystroke —
 * so the process still serving is the one that started before the edit. That is
 * how a bot gets debugged for an afternoon against code that was replaced hours
 * ago, and the recovery (`docker restart`) looks like unrelated flakiness.
 *
 * ── What it deliberately does NOT do ────────────────────────────────────────
 *
 * Retry anything other than `EADDRINUSE`. A malformed port, a permission
 * refusal or an exhausted descriptor table will not resolve by asking again,
 * and turning them into a slow failure only hides them.
 *
 * And it gives up. The bound exists so that a port held by something that is
 * NOT a predecessor — a second copy of the bot, an unrelated service — is still
 * a crash with the real error on it, a few seconds later. A bot that retried
 * forever would sit there logging nothing while its health check failed, which
 * is a worse failure than the one it replaced.
 */

/** `EADDRINUSE` and nothing else; anything else is rethrown untouched. */
function isPortBusy(err: unknown): boolean {
  return (err as NodeJS.ErrnoException | null)?.code === 'EADDRINUSE';
}

export interface ClaimPortOptions {
  /** Total tries, the first included. */
  attempts?: number;
  /** Pause between tries. */
  delayMs?: number;
  /** Called before each wait, for the one line an operator needs to see. */
  onBusy?: (attemptsLeft: number) => void;
  /** Injectable so tests do not spend the wall clock. */
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Roughly four seconds of patience, in steps short enough that an ordinary
 * handover costs one or two of them. Measured against the thing it waits for:
 * this bot's graceful shutdown closes the gateway and the broker consumers in
 * about half a second.
 */
const ATTEMPTS = 20;
const DELAY_MS = 200;

export async function claimPort(
  // `unknown` rather than `void`: `app.listen` resolves with the http server,
  // and what a bind hands back is not this function's business.
  bind: () => Promise<unknown>,
  options: ClaimPortOptions = {},
): Promise<void> {
  const attempts = options.attempts ?? ATTEMPTS;
  const delayMs = options.delayMs ?? DELAY_MS;
  const sleep =
    options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));

  for (let left = attempts - 1; ; left--) {
    try {
      await bind();
      return;
    } catch (err) {
      // The last attempt reports the real error rather than a summary of ours:
      // whoever reads it needs the port number and the code, not our count.
      if (left <= 0 || !isPortBusy(err)) throw err;
      options.onBusy?.(left);
      await sleep(delayMs);
    }
  }
}
