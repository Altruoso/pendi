// The seams. Everything platform-shaped or deployment-shaped enters through
// one of these three, and nothing else in the package knows how they are
// implemented.
//
// Keeping them small is the point: a Slack or Matrix adapter should be
// rendering and transport, and the shorter this file is, the more of that
// promise is real.

import type { ChatPlatformKind } from "@pendi/types";
import type { Reply } from "./replies";

/**
 * What we know about a platform identity after asking.
 *
 * A discriminated union rather than a nullable token, so "not linked" carries
 * the thing the caller actually needs next — the URL to send the person to.
 * There is no third state: a broker that cannot answer throws, and the pipeline
 * apologises. "Linked but tokenless" would be a state every handler has to
 * remember to check, so it isn't one.
 */
export type LinkResolution =
  | {
      linked: true;
      /**
       * The Pendi user id this identity resolves to.
       *
       * **Absent when the broker cannot know it.** The service-secret broker
       * gets it from the mint response and always supplies it. The
       * device-authorization broker does not: it holds a plain user session
       * with no link row behind it, so there is no id to report without
       * spending a request to go and ask. Rather than inventing a synthetic
       * one — which would silently become a wrong key the moment anything
       * stored per-user — the field is simply missing, and callers that need a
       * real Pendi id (the focus watcher's per-user stream) must fetch it or
       * key by the platform identity they already hold.
       */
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
      /** Where to send the person to connect. The pipeline draws this as a URL
       *  button, which needs no custom id and never comes back to us. */
      linkUrl: string;
      /** For the device-code flow, the short code the person types on that
       *  page. Absent for the approval-URL flow, where the URL carries it. */
      userCode?: string;
    };

/**
 * How a platform identity becomes permission to act.
 *
 * Two implementations ship (see `brokers/`), and the difference between them is
 * WHO is trusted, not how they are called:
 *
 * - `createHttpTokenBroker` holds the deployment's service secret and mints
 *   sessions for identities that have already approved. It is for the operator
 *   of a Pendi instance, running a bot inside their own network.
 * - `createDeviceAuthTokenBroker` holds nothing. The person authorises the bot
 *   themselves, per account, through the device-authorization flow, and can
 *   revoke it like any other session. It is for everybody else.
 *
 * A third-party embedding this package should reach for the second one. The
 * secret is the instance operator's, and is never shared (docs/BOT.md
 * § "Third-party bots").
 */
export interface TokenBroker {
  resolve(
    platform: ChatPlatformKind,
    platformUserId: string,
  ): Promise<LinkResolution>;
  /** Disconnect this identity. Idempotent: disconnecting something already
   *  disconnected is a success, because that is the state the caller wanted. */
  unlink(platform: ChatPlatformKind, platformUserId: string): Promise<void>;
  /**
   * The credential you last handed out was rejected — forget it, but do NOT
   * disconnect the person.
   *
   * Optional, because a broker that mints a fresh token on every `resolve` has
   * nothing to forget; the service-secret broker implements it as a no-op. It
   * matters for a broker that CACHES a credential of its own: the
   * device-authorization one holds a granted session for as long as the server
   * said it would live, and if that session dies early — revoked from Settings,
   * or the deployment's secret rotated — nothing else would ever evict it. The
   * session cache clearing its copy is not enough, because the next `resolve`
   * would hand back the same dead grant, forever.
   */
  invalidate?(
    platform: ChatPlatformKind,
    platformUserId: string,
  ): Promise<void>;
}

/**
 * Somewhere to park a payload that is too big — or too private — for a button
 * id, retrievable by a short nonce.
 *
 * **Only three things belong in here**: an oversized action, a search result
 * snapshot the user is about to accept, and an AI commit payload. Never domain
 * state. A cached to-do is a to-do that has since been completed on somebody's
 * phone, and a button that acts on it writes the past back over the present.
 * Buttons carry ids; handlers re-read.
 */
export interface PendingActionStore {
  /** Park a payload; returns the nonce that fetches it back. */
  put(payload: unknown, ttlSec?: number): Promise<string>;
  /** Fetch and CONSUME. Single-use, so a double-tap can't commit twice — the
   *  second press finds nothing and says so warmly. */
  take(nonce: string): Promise<unknown | null>;
  /** Look without consuming — for rendering a card whose button hasn't been
   *  pressed yet. */
  peek(nonce: string): Promise<unknown | null>;
}

/** 15 minutes: long enough to walk away from a search and come back, short
 *  enough that a payload doesn't outlive the conversation that made it. */
export const DEFAULT_PENDING_TTL_SEC = 15 * 60;

/** Beyond this many live entries the oldest are dropped. A bot that is never
 *  restarted must not grow forever, and the cost of losing the oldest entry is
 *  one warm "ask me again". */
const MAX_ENTRIES = 5000;

interface Entry {
  payload: unknown;
  expiresAtMs: number;
}

/**
 * The default store: in memory, single-process.
 *
 * Right for one bot process, and deliberately not right for a sharded fleet —
 * a nonce minted on shard A is not findable on shard B, and the person gets
 * "that one's expired" for a button they just watched appear. A multi-process
 * deployment implements {@link PendingActionStore} over Redis or the like; the
 * interface is three methods for exactly that reason.
 */
export class MemoryPendingActionStore implements PendingActionStore {
  private readonly entries = new Map<string, Entry>();
  private seq = 0;

  constructor(private readonly now: () => number = Date.now) {}

  async put(
    payload: unknown,
    ttlSec = DEFAULT_PENDING_TTL_SEC,
  ): Promise<string> {
    this.sweep();
    // Insertion order + a counter: Map preserves insertion order, so the LRU
    // eviction below is just "drop from the front".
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

  /** Drop what has expired. Called on write rather than on a timer, so an idle
   *  process holds no interval open. */
  private sweep(): void {
    const t = this.now();
    for (const [k, v] of this.entries) {
      if (v.expiresAtMs <= t) this.entries.delete(k);
    }
  }
}

/**
 * One logical, editable response.
 *
 * A command produces ONE answer that may change while it is being produced —
 * the AI turn is the obvious case, streaming from "Thinking…" to a finished
 * message. Modelling that as update-then-finish rather than as a stream of
 * messages is what keeps a chat readable: the person watches one message become
 * the answer instead of receiving nine.
 *
 * `finish` is terminal and called exactly once. An adapter on a platform that
 * cannot edit (`caps.edits === false`) is free to drop every `update` and send
 * only the `finish` — the contract is that the LAST thing passed is the answer.
 */
export interface ReplyPort {
  update(reply: Reply): Promise<void>;
  finish(reply: Reply): Promise<void>;
}
