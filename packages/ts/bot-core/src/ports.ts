// The seams. Everything platform-shaped or deployment-shaped enters through one
// of these four. Keeping them small is the point: an adapter should be
// rendering and transport, and the shorter this file is, the more of that
// promise is real.

import type { ChatPlatformKind } from "@pendi/types";
import type { Reply } from "./replies";

/** What we know about a platform identity after asking. A union rather than a
 *  nullable token, so "not linked" carries what the caller needs next. **There
 *  is no third state:** a broker that cannot answer THROWS, and "linked but
 *  tokenless" would be a state every handler has to remember to check. */
export type LinkResolution =
  | {
      linked: true;
      /** The Pendi user id this identity resolves to. **Absent when the broker
       *  cannot know it** — the device-authorization one holds a plain user
       *  session with no link row behind it. A synthetic id would silently
       *  become a wrong key the moment anything stored per-user, so the field
       *  is simply missing and callers needing a real one fetch it or key by
       *  the platform identity they hold. */
      pendiUserId?: string;
      /** A short-lived bearer token — minutes, not days (docs/BOT.md
       *  § "Minting a session"). */
      token: string;
      /** ISO datetime. The session cache re-mints before this, never after. */
      expiresAt: string;
      /** The IANA zone captured when the person approved, if any. */
      timezone?: string;
    }
  | {
      linked: false;
      /** Where to send the person to connect. Drawn as a URL button, which
       *  needs no custom id and never comes back to us. */
      linkUrl: string;
      /** For the device-code flow, the short code the person types on that
       *  page. Absent for the approval-URL flow, where the URL carries it. */
      userCode?: string;
    };

/**
 * How a platform identity becomes permission to act. Two implementations ship
 * (`brokers/`), and the difference is WHO is trusted:
 *
 * - `createHttpTokenBroker` holds the deployment's service secret — for the
 *   operator of a Pendi instance, running a bot inside their own network.
 * - `createDeviceAuthTokenBroker` holds nothing; the person authorises the bot
 *   themselves and can revoke it like any other session.
 *
 * **A third party embedding this package reaches for the second.** The secret
 * is the instance operator's and is never shared (docs/BOT.md § "Third-party
 * bots").
 */
export interface TokenBroker {
  resolve(
    platform: ChatPlatformKind,
    platformUserId: string,
  ): Promise<LinkResolution>;
  /** Disconnect this identity. Idempotent: disconnecting something already
   *  disconnected is a success, because that is the state the caller wanted. */
  unlink(platform: ChatPlatformKind, platformUserId: string): Promise<void>;
  /** The credential you last handed out was rejected — forget it, but do NOT
   *  disconnect the person. Optional, because a broker minting a fresh token on
   *  every `resolve` has nothing to forget. It matters for one that CACHES:
   *  a granted session revoked early is otherwise never evicted, because the
   *  session cache clearing its copy just re-asks and gets the dead grant. */
  invalidate?(
    platform: ChatPlatformKind,
    platformUserId: string,
  ): Promise<void>;
}

/** Somewhere to park a payload too big — or too private — for a button id.
 *  **Only three things belong in here**: an oversized action, a search-result
 *  snapshot the user is about to accept, and an AI commit payload. Never DOMAIN
 *  STATE: a cached to-do is one since completed on somebody's phone, and a
 *  button acting on it writes the past over the present. */
export interface PendingActionStore {
  /** Park a payload; returns the nonce that fetches it back. */
  put(payload: unknown, ttlSec?: number): Promise<string>;
  /** Fetch and CONSUME. Single-use, so a double-tap cannot commit twice. */
  take(nonce: string): Promise<unknown | null>;
  /** Look without consuming — for rendering a card whose button hasn't been
   *  pressed yet. */
  peek(nonce: string): Promise<unknown | null>;
}

/** Long enough to walk away from a search and come back, short enough that a
 *  payload does not outlive the conversation that made it. */
export const DEFAULT_PENDING_TTL_SEC = 15 * 60;

/** Beyond this many live entries the oldest are dropped: a bot that is never
 *  restarted must not grow forever, and losing the oldest costs one warm "ask
 *  me again". */
const MAX_ENTRIES = 5000;

interface Entry {
  payload: unknown;
  expiresAtMs: number;
}

/** The default store: in memory, single-process. **Deliberately not right for a
 *  sharded fleet** — a nonce minted on shard A is not findable on shard B, and
 *  the person gets "that one's expired" for a button they just watched appear.
 *  A multi-process deployment implements {@link PendingActionStore} itself. */
export class MemoryPendingActionStore implements PendingActionStore {
  private readonly entries = new Map<string, Entry>();
  private seq = 0;

  constructor(private readonly now: () => number = Date.now) {}

  async put(
    payload: unknown,
    ttlSec = DEFAULT_PENDING_TTL_SEC,
  ): Promise<string> {
    this.sweep();
    // Map preserves insertion order, so the eviction below is "drop from the
    // front".
    const nonce = `${(this.seq++).toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    this.entries.set(nonce, {
      payload,
      expiresAtMs: this.now() + ttlSec * 1000,
    });
    while (this.entries.size > MAX_ENTRIES) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      this.entries.delete(oldest.value);
    }
    return nonce;
  }

  async take(nonce: string): Promise<unknown | null> {
    const hit = this.entries.get(nonce);
    if (!hit) return null;
    this.entries.delete(nonce);
    return hit.expiresAtMs > this.now() ? hit.payload : null;
  }

  async peek(nonce: string): Promise<unknown | null> {
    const hit = this.entries.get(nonce);
    if (!hit) return null;
    if (hit.expiresAtMs <= this.now()) {
      this.entries.delete(nonce);
      return null;
    }
    return hit.payload;
  }

  /** Drop what has expired. Called on WRITE rather than on a timer, so an idle
   *  process holds no interval open. */
  private sweep(): void {
    const t = this.now();
    for (const [k, v] of this.entries) {
      if (v.expiresAtMs <= t) this.entries.delete(k);
    }
  }
}

/**
 * One logical, editable response. A command produces ONE answer that may change
 * while it is produced, and update-then-finish is what keeps a chat readable:
 * the person watches one message become the answer instead of receiving nine.
 *
 * `finish` is terminal and called exactly once. An adapter that cannot edit
 * (`caps.edits === false`) may drop every `update` — **the contract is that the
 * LAST thing passed is the answer.**
 */
export interface ReplyPort {
  update(reply: Reply): Promise<void>;
  finish(reply: Reply): Promise<void>;
}

/**
 * Where the runtime says what it just did.
 *
 * **The seam exists because this package's failure mode is silence.** A slash
 * command is answered by EDITING a placeholder somebody is already looking at,
 * so a handler that throws, a mint that 403s, or a `finish` the platform
 * rejects all look identical from the outside: "Pendi is thinking…", forever.
 * The pipeline catches every one of those and answers warmly, which is right
 * for the person and leaves the operator with nothing.
 *
 * Deployment-shaped like the other three: a container passes its host's logger,
 * a test passes an array, an embedder passes nothing and gets {@link SILENT_LOG}.
 * What the trail looks like, and how to read the line it stops on, is
 * docs/BOT.md § "When a command never answers".
 *
 * `fields` is structured rather than interpolated so a deployment shipping JSON
 * logs can filter on `command` or `ms` without parsing a sentence.
 */
export interface BotLog {
  info(event: string, fields?: LogFields): void;
  error(event: string, err: unknown, fields?: LogFields): void;
}

/** What may ride alongside an event. **Never a token, never a person's own
 *  words** — an id and a duration are enough to find a failure, and a log is
 *  the one place a secret survives past its expiry. */
export type LogFields = Record<string, string | number | boolean | undefined>;

/** The default: nothing is said. */
export const SILENT_LOG: BotLog = {
  info: () => {},
  error: () => {},
};
