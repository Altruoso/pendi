// Turning an action into a string a platform will hand back, and back again.
//
// Every chat platform that has buttons gives each one a small opaque id and
// returns it on press. Discord calls it `custom_id` and allows 100 characters;
// others are similar or smaller. So the wire format here is deliberately
// austere: a version, a kind, and the fields, pipe-separated.
//
//     1|tracker.log|tracker:abc|1
//
// **The leading version is the whole upgrade story.** A button drawn today can
// be pressed next month, by which time the bot has been redeployed and this
// file has changed. Refusing to decode an unknown version — rather than
// guessing at fields that may have moved — is what turns "a stale button did
// something surprising" into "a stale button said it was stale". `decodeAction`
// returns null and the pipeline answers warmly; it never half-parses.

import { CONSERVATIVE_LIMITS, limit } from "../limits";
import type { BotAction, BotActionKind, ProgressPickSubject } from "./types";

/** Wire-format version. Bump when a kind's FIELDS change meaning; adding a new
 *  kind does not need a bump, because an old bot rejects unknown kinds anyway. */
const VERSION = "1";

/**
 * The default id budget, in characters.
 *
 * Deliberately the CONSERVATIVE figure rather than Discord's, because this is
 * what a caller gets when it passes no platform of its own: an id that fits
 * here fits everywhere. An adapter should pass `caps.limits.actionIdChars`
 * (`DISCORD_LIMITS.actionIdChars` is 96 — Discord's true 100, less four
 * characters of room for an adapter's own routing prefix).
 *
 * An encoding over budget is never truncated: truncation produces a
 * *valid-looking* id that decodes to the wrong row. It goes through the pending
 * store instead — see {@link encodeActionRef}.
 */
export const ACTION_ID_BUDGET = CONSERVATIVE_LIMITS.actionIdChars;

/** Thrown by {@link encodeAction} when a payload can't fit. Callers holding a
 *  store should use {@link encodeActionRef}, which handles this for them. */
export class ActionTooLargeError extends Error {
  readonly encoded: string;
  /** Which action overflowed — without it the message names a length and a
   *  budget but not the button, and every `progress.pick` looks alike. */
  readonly kind: BotActionKind;
  readonly budget: number;
  constructor(encoded: string, kind: BotActionKind, budget: number) {
    super(
      `Encoded "${kind}" action is ${encoded.length} chars, over the ${budget}-char id budget. ` +
        `Build this button with encodeActionRef(action, store, budget), which parks the ` +
        `payload in the PendingActionStore and draws a small reference instead.`,
    );
    this.name = "ActionTooLargeError";
    this.encoded = encoded;
    this.kind = kind;
    this.budget = budget;
  }
}

// `|` separates fields and `\` escapes, so both need escaping inside a field.
// Ids from SurrealDB (`tracker:abc`) contain neither, but a user-supplied
// string might, and a field that eats the separator would shift every field
// after it.
function esc(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/\|/g, "\\|");
}

/** Split on unescaped `|`, unescaping as we go. */
function splitFields(s: string): string[] {
  const out: string[] = [];
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "\\" && i + 1 < s.length) {
      cur += s[i + 1];
      i++;
    } else if (c === "|") {
      out.push(cur);
      cur = "";
    } else {
      cur += c;
    }
  }
  out.push(cur);
  return out;
}

function fieldsOf(a: BotAction): string[] {
  switch (a.kind) {
    case "todo.done":
      return [a.todoId];
    case "tracker.log":
      return [a.trackerId, String(a.delta)];
    case "media.track":
      return [a.nonce];
    case "playlist.ep":
      return [a.mediaId];
    case "playlist.pursue":
      return [a.mediaId];
    case "progress.pick":
      return [a.subject, a.id, a.extra ?? ""];
    case "pomodoro.ctl":
      return [a.op];
    case "reminder.dismiss":
      return [a.reminderId];
    case "project.step":
      return [a.projectId, a.stepId, a.op];
    case "hangout.rsvp":
      return [a.hangoutId, a.going ? "1" : "0"];
    case "compare.reveal":
      return [a.comparisonId];
    case "page.turn":
      return [a.cursor, String(a.page)];
    case "ai.commit":
      return [a.nonce];
    case "ai.dismiss":
      return [a.nonce];
    case "link.unlink":
      return [a.confirmed ? "1" : "0"];
    case "ref":
      return [a.of, a.nonce];
  }
}

/**
 * Encode an action into a platform button id.
 *
 * Throws {@link ActionTooLargeError} past the budget rather than returning
 * something that won't survive the round trip. Handlers that build buttons from
 * user-sized data should call {@link encodeActionRef} instead, which falls back
 * to a stored nonce.
 */
export function encodeAction(
  action: BotAction,
  maxIdChars: number = ACTION_ID_BUDGET,
): string {
  const budget = limit(maxIdChars, ACTION_ID_BUDGET, 8);
  const encoded = [VERSION, action.kind, ...fieldsOf(action).map(esc)].join(
    "|",
  );
  if (encoded.length > budget) {
    throw new ActionTooLargeError(encoded, action.kind, budget);
  }
  return encoded;
}

// What `page.turn` costs before the cursor gets a single character: the
// version, the kind, the separators and a page number. MEASURED rather than
// counted by hand, so it cannot drift the next time the wire format changes —
// a hardcoded 16 here would go quietly wrong on the day someone bumps VERSION
// to a two-digit number, and "quietly wrong" means cursors that spill to the
// store for no reason a reader could see.
const PAGE_TURN_OVERHEAD = encodeAction(
  { kind: "page.turn", cursor: "", page: 9999 },
  Number.MAX_SAFE_INTEGER,
).length;

/**
 * How many characters of cursor fit inline in a page button, for this platform.
 *
 * A cursor over this length still WORKS — {@link encodeActionRef} parks it in
 * the pending store and draws a `ref` — but a stored payload has a TTL, so a
 * page button somebody scrolls back to next week answers "that button is from
 * an older Pendi" where an inline one would still turn the page. Paging is
 * exactly the feature people scroll back to, so the difference is worth
 * designing a cursor around: offsets and short ids fit, a serialised query
 * doesn't.
 *
 * Two caveats the arithmetic can't hide:
 *
 * - `|` and `\` inside a cursor are escaped, so each one costs two characters
 *   of this budget. Keep cursors to plain id characters and neither appears.
 * - The reserve assumes a page number of at most four digits. A list with ten
 *   thousand pages has a problem this function is not the answer to.
 */
export function pageCursorBudget(
  maxIdChars: number = ACTION_ID_BUDGET,
): number {
  return Math.max(
    0,
    limit(maxIdChars, ACTION_ID_BUDGET, 8) - PAGE_TURN_OVERHEAD,
  );
}

/** Just enough of the pending store for the codec; the full port is in
 *  ports.ts, and this avoids a cycle between the two. */
interface PutOnly {
  put(payload: unknown, ttlSec?: number): Promise<string>;
}

/**
 * Encode an action, spilling to the pending store if it won't fit.
 *
 * This is what handlers use. The overflow path stores the whole action and
 * draws a `ref` in its place; the dispatcher resolves the ref back before any
 * spec runs, so a handler that spilled and one that didn't behave identically.
 *
 * The tradeoff is honest and worth stating: a spilled action lives in the
 * store's TTL, so a very old button whose entry has expired answers "that
 * button is from an older Pendi" instead of working. A button small enough to
 * encode inline works forever. That is why the payloads in `actions/types.ts`
 * are kept small — the budget is not a formality.
 */
export async function encodeActionRef(
  action: BotAction,
  store: PutOnly,
  maxIdChars: number = ACTION_ID_BUDGET,
): Promise<string> {
  try {
    return encodeAction(action, maxIdChars);
  } catch (err) {
    if (!(err instanceof ActionTooLargeError)) throw err;
    const nonce = await store.put(action);
    return encodeAction({ kind: "ref", of: action.kind, nonce }, maxIdChars);
  }
}

const KINDS = new Set<BotActionKind>([
  "todo.done",
  "tracker.log",
  "media.track",
  "playlist.ep",
  "playlist.pursue",
  "progress.pick",
  "pomodoro.ctl",
  "reminder.dismiss",
  "project.step",
  "hangout.rsvp",
  "compare.reveal",
  "page.turn",
  "ai.commit",
  "ai.dismiss",
  "link.unlink",
  "ref",
]);

const PROGRESS_SUBJECTS = new Set<ProgressPickSubject>([
  "pursuit",
  "project-step",
  "media",
]);

/**
 * Decode a button id, or null if it is not one we can act on.
 *
 * Null is the answer for every kind of "not ours": a different version, a kind
 * this build doesn't have, a field that isn't a number, a truncated payload.
 * The caller turns all of them into the same warm line, because to the person
 * pressing the button they are the same event — the button is old.
 */
export function decodeAction(raw: string): BotAction | null {
  const parts = splitFields(raw);
  if (parts.length < 2) return null;
  const [version, kind, ...fields] = parts;
  if (version !== VERSION) return null;
  if (!KINDS.has(kind as BotActionKind)) return null;

  switch (kind as BotActionKind) {
    case "todo.done":
      return fields[0] ? { kind: "todo.done", todoId: fields[0] } : null;
    case "tracker.log": {
      // `Number("")` is 0, not NaN — so a truncated id ("1|tracker.log|abc|")
      // would decode as a delta of ZERO, and a zero result REMOVES the day's
      // key entirely (docs/BOT.md § "Logging a tracker"). A malformed button
      // must never be able to erase a day; check for the empty field before
      // the number, exactly as this file's docstring promises.
      if (!fields[0] || !fields[1]?.trim()) return null;
      const delta = Number(fields[1]);
      if (!Number.isFinite(delta)) return null;
      return { kind: "tracker.log", trackerId: fields[0], delta };
    }
    case "media.track":
      return fields[0] ? { kind: "media.track", nonce: fields[0] } : null;
    case "playlist.ep":
      return fields[0] ? { kind: "playlist.ep", mediaId: fields[0] } : null;
    case "playlist.pursue":
      return fields[0] ? { kind: "playlist.pursue", mediaId: fields[0] } : null;
    case "progress.pick": {
      const subject = fields[0] as ProgressPickSubject;
      if (!PROGRESS_SUBJECTS.has(subject) || !fields[1]) return null;
      return {
        kind: "progress.pick",
        subject,
        id: fields[1],
        ...(fields[2] ? { extra: fields[2] } : {}),
      };
    }
    case "pomodoro.ctl": {
      const op = fields[0];
      if (
        op !== "start" &&
        op !== "pause" &&
        op !== "resume" &&
        op !== "stop"
      ) {
        return null;
      }
      return { kind: "pomodoro.ctl", op };
    }
    case "reminder.dismiss":
      return fields[0]
        ? { kind: "reminder.dismiss", reminderId: fields[0] }
        : null;
    case "project.step": {
      // All three or nothing. A step addressed by one id is a step we cannot
      // find, and an unknown verb is a button from a build that had one we
      // don't — both are "not a button we can act on", which is what null says.
      const op = fields[2];
      if (!fields[0] || !fields[1]) return null;
      if (op !== "log" && op !== "done" && op !== "reopen") return null;
      return {
        kind: "project.step",
        projectId: fields[0],
        stepId: fields[1],
        op,
      };
    }
    case "hangout.rsvp":
      // The answer is checked before the id, the way `link.unlink` checks its
      // own: an empty field would read as "not going" through a truthiness
      // test, and silently declining on somebody's behalf is the one failure
      // this button must not have.
      if (fields[1] !== "0" && fields[1] !== "1") return null;
      if (!fields[0]) return null;
      return {
        kind: "hangout.rsvp",
        hangoutId: fields[0],
        going: fields[1] === "1",
      };
    case "page.turn": {
      // The `tracker.log` trap again, and worth repeating rather than trusting
      // the reader to remember it: `Number("")` is 0, so a truncated id would
      // decode as page ZERO — a page that does not exist, which every handler
      // would then have to defend against separately. An empty cursor is the
      // same class of nothing: the command has no list to resolve. Both are
      // "not a button we can act on", which is what null means here.
      if (!fields[0] || !fields[1]?.trim()) return null;
      const page = Number(fields[1]);
      if (!Number.isFinite(page) || page < 1) return null;
      return { kind: "page.turn", cursor: fields[0], page: Math.floor(page) };
    }
    case "compare.reveal":
      return fields[0]
        ? { kind: "compare.reveal", comparisonId: fields[0] }
        : null;
    case "ai.commit":
      return fields[0] ? { kind: "ai.commit", nonce: fields[0] } : null;
    case "ai.dismiss":
      return fields[0] ? { kind: "ai.dismiss", nonce: fields[0] } : null;
    case "link.unlink":
      if (fields[0] !== "0" && fields[0] !== "1") return null;
      return { kind: "link.unlink", confirmed: fields[0] === "1" };
    case "ref": {
      const of = fields[0] as BotActionKind;
      if (!KINDS.has(of) || of === "ref" || !fields[1]) return null;
      return { kind: "ref", of, nonce: fields[1] };
    }
  }
}
