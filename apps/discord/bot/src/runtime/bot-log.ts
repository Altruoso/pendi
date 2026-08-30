// The core's `BotLog`, spoken through Nest's logger.
//
// **Why the core needs one at all:** a slash command answers by editing a
// placeholder Discord is already showing, so a handler that throws, a mint that
// is refused, and an edit the platform rejects are indistinguishable from
// outside — "Pendi is thinking…", until Discord expires it. The pipeline
// catches all three and apologises warmly, which is right for the person and
// leaves an operator with nothing to read.
//
// Structured fields rather than a sentence: `command=/allowance user=… ms=812`
// is greppable by any of the three, and the one that matters is `ms` — a
// command that never reached "reply sent" is a command whose last breadcrumb
// names the step it is still inside.

import { Logger } from '@nestjs/common';
import type { BotLog, LogFields } from '@pendi/bot-core';

/** An error's own words, plus the status when it carries one — a `PendiApiError`
 *  already puts the route and the server's reason in its message, and Discord's
 *  `DiscordAPIError` puts the rejected field in its. Anything else is stringified
 *  rather than dropped, because "[object Object]" is worse than a long line. */
function reason(err: unknown): string {
  if (err instanceof Error) {
    const code = (err as { code?: unknown }).code;
    const status = (err as { status?: unknown }).status;
    const tags = [
      err.name,
      code !== undefined ? `code=${String(code)}` : '',
      status !== undefined ? `status=${String(status)}` : '',
    ].filter(Boolean);
    return `${tags.join(' ')} — ${err.message}`;
  }
  return String(err);
}

function pairs(fields?: LogFields): string {
  if (!fields) return '';
  const parts = Object.entries(fields)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}=${String(v)}`);
  return parts.length > 0 ? ` [${parts.join(' ')}]` : '';
}

/** One logger for the whole runtime. The context is the RUNTIME rather than the
 *  command, so every breadcrumb from every command sorts together and the
 *  command is a field you filter on. */
export function createBotLog(context = 'BotRuntime'): BotLog {
  const log = new Logger(context);
  return {
    info: (event, fields) => log.log(`${event}${pairs(fields)}`),
    error: (event, err, fields) =>
      // The stack as Nest's second argument, so a thrown error keeps it and a
      // rejected string does not grow a fake one.
      log.error(
        `${event}${pairs(fields)}: ${reason(err)}`,
        err instanceof Error ? err.stack : undefined,
      ),
  };
}
