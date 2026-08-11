// Keeping a drawn timer card honest when the timer moves somewhere else.
//
// The live focus row is shared: a person can start a run from the bot, then
// pause it on their phone. The card the bot drew is now wrong, and nothing
// about the timer's design fixes that on its own — deriving from a stored row
// means a card is right whenever it is REDRAWN, not that it redraws itself.
//
// So this watcher listens and tells the adapter when to redraw. Three
// properties, and the first one is forced by the event's shape:
//
// **One connection per WATCHED USER, not one for the bot.** `focus.changed`
// carries no payload at all — the realtime stream is already scoped to the
// signed-in user, so "whose timer moved" is answered by WHICH stream the event
// arrived on. A single shared connection could not tell one person's timer from
// another's, so the watcher opens one per user with a card on screen.
//
// **It only exists while somebody is looking.** A user's connection opens with
// their first registered card and closes with their last. A bot with no live
// timers on screen holds no streams at all.
//
// **It never renders.** Editing a message is the adapter's job — only it knows
// which message, in which channel, on which platform. The watcher's entire
// output is "redraw this".

import type { PendiClient } from "@pendi/client";

/** Backoff between reconnects, growing to a ceiling. A dropped stream costs
 *  nothing — the next redraw derives from the row — so there is no hurry. */
const BACKOFF_START_MS = 1000;
const BACKOFF_MAX_MS = 30_000;

/** Called when the watched user's focus row changes. Redraw the message. */
export type FocusChangeHandler = () => void | Promise<void>;

interface UserWatch {
  api: PendiClient;
  cards: Map<string, FocusChangeHandler>;
  controller: AbortController | undefined;
  running: boolean;
  backoffMs: number;
}

/**
 * Watches `focus.changed` for the users who currently have a timer card drawn.
 *
 * One instance per bot process. `clientFor` supplies an authenticated client
 * for a given Pendi user — in practice the same construction the pipeline does,
 * reading the same session cache, so a watched stream survives a token refresh.
 */
export class FocusWatcher {
  private readonly users = new Map<string, UserWatch>();

  constructor(
    private readonly clientFor: (pendiUserId: string) => PendiClient,
  ) {}

  /**
   * Register a drawn card; returns the function that removes it.
   *
   * Returning the disposer rather than exposing `unregister(id)` means an
   * adapter cannot forget which key it used — the only way to unregister is to
   * hold the thing that does it.
   */
  register(
    pendiUserId: string,
    cardId: string,
    onChange: FocusChangeHandler,
  ): () => void {
    let watch = this.users.get(pendiUserId);
    if (!watch) {
      watch = {
        api: this.clientFor(pendiUserId),
        cards: new Map(),
        controller: undefined,
        running: false,
        backoffMs: BACKOFF_START_MS,
      };
      this.users.set(pendiUserId, watch);
    }
    watch.cards.set(cardId, onChange);
    this.ensureOpen(pendiUserId, watch);

    return () => {
      const w = this.users.get(pendiUserId);
      if (!w) return;
      w.cards.delete(cardId);
      if (w.cards.size === 0) this.closeUser(pendiUserId);
    };
  }

  /** How many cards are watched in total. The connections' existence follows
   *  this number; exposed for tests and for a health line. */
  get watching(): number {
    let n = 0;
    for (const w of this.users.values()) n += w.cards.size;
    return n;
  }

  /** How many streams are currently open. */
  get connections(): number {
    let n = 0;
    for (const w of this.users.values()) if (w.running) n++;
    return n;
  }

  /** Drop everything — for a clean shutdown. */
  stopAll(): void {
    for (const id of [...this.users.keys()]) this.closeUser(id);
  }

  private ensureOpen(pendiUserId: string, watch: UserWatch): void {
    if (watch.running) return;
    watch.running = true;
    void this.loop(pendiUserId, watch);
  }

  private closeUser(pendiUserId: string): void {
    const w = this.users.get(pendiUserId);
    if (!w) return;
    w.running = false;
    w.controller?.abort();
    this.users.delete(pendiUserId);
  }

  private async loop(pendiUserId: string, watch: UserWatch): Promise<void> {
    while (watch.running && watch.cards.size > 0) {
      const controller = new AbortController();
      watch.controller = controller;
      try {
        for await (const ev of watch.api.subscribeUpdates(controller.signal)) {
          if (!watch.running) break;
          // A delivered frame means the connection is healthy; reset the
          // backoff so a long-lived stream that eventually drops reconnects
          // promptly rather than at the last failure's interval.
          watch.backoffMs = BACKOFF_START_MS;
          if (ev.type !== "focus.changed") continue;
          await this.fanOut(watch);
        }
      } catch {
        // Dropped or refused. Nothing is lost: the row is on the server, and
        // the next redraw derives the truth from it.
      }
      if (!watch.running || watch.cards.size === 0) break;
      await sleep(watch.backoffMs);
      watch.backoffMs = Math.min(watch.backoffMs * 2, BACKOFF_MAX_MS);
    }
    watch.running = false;
  }

  /** Notify every card this user has drawn. A throwing callback must not take
   *  the stream down with it. */
  private async fanOut(watch: UserWatch): Promise<void> {
    for (const onChange of [...watch.cards.values()]) {
      try {
        await onChange();
      } catch {
        /* one card's redraw failing is not the watcher's problem */
      }
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
