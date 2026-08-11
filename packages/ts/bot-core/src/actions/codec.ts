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

import type { BotAction, BotActionKind, ProgressPickSubject } from "./types";

/** Wire-format version. Bump when a kind's FIELDS change meaning; adding a new
 *  kind does not need a bump, because an old bot rejects unknown kinds anyway. */
const VERSION = "1";

/**
 * The id budget, in characters.
 *
 * Discord's `custom_id` maximum is 100; 96 leaves a little room for an adapter
 * that needs to prefix its own routing. An encoding over budget is not
 * truncated — truncation would produce a *valid-looking* id that decodes to the
 * wrong row — it goes through the pending store instead (see
 * {@link encodeActionRef}).
 */
export const ACTION_ID_BUDGET = 96;

/** Thrown by {@link encodeAction} when a payload can't fit. Callers holding a
 *  store should use {@link encodeActionRef}, which handles this for them. */
export class ActionTooLargeError extends Error {
  readonly encoded: string;
  constructor(encoded: string) {
    super(
      `Encoded action is ${encoded.length} chars, over the ${ACTION_ID_BUDGET} budget`,
    );
    this.name = "ActionTooLargeError";
    this.encoded = encoded;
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
    case "progress.pick":
      return [a.subject, a.id, a.extra ?? ""];
    case "pomodoro.ctl":
      return [a.op];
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
export function encodeAction(action: BotAction): string {
  const encoded = [VERSION, action.kind, ...fieldsOf(action).map(esc)].join(
    "|",
  );
  if (encoded.length > ACTION_ID_BUDGET) throw new ActionTooLargeError(encoded);
  return encoded;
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
): Promise<string> {
  try {
    return encodeAction(action);
  } catch (err) {
    if (!(err instanceof ActionTooLargeError)) throw err;
    const nonce = await store.put(action);
    return encodeAction({ kind: "ref", of: action.kind, nonce });
  }
}

const KINDS = new Set<BotActionKind>([
  "todo.done",
  "tracker.log",
  "media.track",
  "playlist.ep",
  "progress.pick",
  "pomodoro.ctl",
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
      const delta = Number(fields[1]);
      if (!fields[0] || !Number.isFinite(delta)) return null;
      return { kind: "tracker.log", trackerId: fields[0], delta };
    }
    case "media.track":
      return fields[0] ? { kind: "media.track", nonce: fields[0] } : null;
    case "playlist.ep":
      return fields[0] ? { kind: "playlist.ep", mediaId: fields[0] } : null;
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
