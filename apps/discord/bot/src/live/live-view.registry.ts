// Keeping a drawn focus card honest.
//
// A focus timer is one row on the server, and every surface renders the same
// session — so a card drawn in Discord goes stale the moment somebody pauses on
// their phone. This registry is the fix, and it is built around one refusal:
// **nothing ticks.** The card's countdown is a Discord timestamp the client
// renders on its own, so a running timer costs zero edits per second. An edit
// happens only when the SESSION changed, which the event bus tells us.
//
// What it holds is deliberately thin: which message to edit, for whom, and what
// it last looked like. No session state, no plan, no to-dos — a bot that caches
// domain state is a bot that writes the past back over the present.
//
// **Single instance.** The map is in memory, so a card registered on one
// process is invisible to another. That is the same assumption the pending
// store and the session cache already make, and it is a real constraint on
// scaling this app horizontally rather than an oversight: two replicas would
// each see every `focus.changed` (the queues are per-instance) and each edit
// only the cards it drew, which is correct but means a person's card stops
// updating if the replica that drew it goes away. The fix, when it is needed,
// is a shared store behind this interface — not a second copy of this map.

import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
} from '@nestjs/common';
import { PendiClient } from '@pendi/client';
import {
  copy,
  isAuthLapse,
  renderFocus,
  type TokenBroker,
} from '@pendi/bot-core';
import { withResponseDeadline } from '../api-fetch';
import { DiscordBotConfig } from '../config/discord-bot.config';
import { TokenBrokerService } from '../link/token-broker.service';
import {
  capabilitiesFor,
  renderReply,
  type DiscordMessage,
} from '../render/renderer';
import { BotRuntimeService } from '../runtime/bot-runtime.service';

/**
 * Where a live card lives, and how long we can still reach it.
 *
 * Two kinds because Discord has two kinds. An ephemeral reply in a guild exists
 * only inside the interaction that made it and can be edited for fifteen
 * minutes through that interaction's webhook, after which it is unreachable
 * forever. A normal message in a DM is a real message the bot can fetch and
 * edit for as long as it exists.
 */
export type LiveCardHandle =
  | { kind: 'rest'; channelId: string; messageId: string }
  | { kind: 'webhook'; token: string; messageId: string; expiresAtMs: number };

/** Editing one drawn card. A port, so the registry's rules can be tested
 *  without a gateway connection or a real webhook. */
export interface LiveCardEditor {
  edit(handle: LiveCardHandle, message: DiscordMessage): Promise<void>;
}

export const LIVE_CARD_EDITOR = 'LIVE_CARD_EDITOR';

/** An untouched card is dropped after this long. Somebody who started a timer
 *  three hours ago and never came back is not watching this message. */
export const IDLE_TTL_MS = 3 * 60 * 60 * 1000;
/** How often the sweep runs. Cheap, and never on the hot path. */
export const SWEEP_INTERVAL_MS = 60 * 60 * 1000;

interface LiveView {
  discordUserId: string;
  ephemeral: boolean;
  handle: LiveCardHandle;
  /** The last message we drew, for dedup. Two cues that produce the same card
   *  should cost one edit, not two. */
  lastRender: string;
  updatedAtMs: number;
}

@Injectable()
export class LiveViewRegistry implements OnModuleDestroy {
  private readonly log = new Logger(LiveViewRegistry.name);
  private readonly views = new Map<string, LiveView>();
  /**
   * The broker, asked directly — with no cache of its own in front of it.
   *
   * This started as a second `SessionCache` and that was a real defect, of
   * exactly the kind this app already refused once (see
   * link/token-broker.service.ts). A cache here has no unlink hook: `ctx.unlink()`
   * is bound to the RUNTIME's cache, so after somebody disconnected, this one
   * would go on holding a valid token and go on editing their focus card for up
   * to fourteen minutes — reading their live session from an account they had
   * just severed. There is no version of that which is acceptable to be fast.
   *
   * Sharing the runtime's cache would be the ideal fix and needs a `@pendi/bot-core`
   * contract change to expose it; that is raised rather than worked around. Until
   * then: `focus.changed` fires on explicit actions only — a person starting,
   * pausing or stopping a timer — so a mint per cue is a handful of requests an
   * hour per watched card, and correctness is worth more than they cost.
   */
  private readonly broker: TokenBroker | null;
  private readonly sweeper: ReturnType<typeof setInterval> | undefined;

  constructor(
    private readonly config: DiscordBotConfig,
    brokers: TokenBrokerService,
    private readonly runtimes: BotRuntimeService,
    @Inject(LIVE_CARD_EDITOR) private readonly editor: LiveCardEditor,
  ) {
    this.broker = brokers.broker;
    if (!this.broker) return;
    this.sweeper = setInterval(() => this.sweep(), SWEEP_INTERVAL_MS);
    // Never hold the process open for a housekeeping timer.
    this.sweeper.unref?.();
  }

  onModuleDestroy(): void {
    if (this.sweeper) clearInterval(this.sweeper);
  }

  /**
   * Watch a card that was just drawn for this person.
   *
   * One card per person: a new run replaces the handle rather than adding one.
   * Two live cards would both be edited on every cue, and the older one is a
   * message the person has already scrolled past.
   */
  async register(
    discordUserId: string,
    ephemeral: boolean,
    handle: LiveCardHandle,
  ): Promise<void> {
    const pendiUserId = await this.pendiUserFor(discordUserId);
    if (!pendiUserId) return;
    this.views.set(pendiUserId, {
      discordUserId,
      ephemeral,
      handle,
      lastRender: '',
      updatedAtMs: Date.now(),
    });
  }

  /** Stop watching — the timer stopped, or the card was replaced by something
   *  that is not a timer. */
  async forget(discordUserId: string): Promise<void> {
    const pendiUserId = await this.pendiUserFor(discordUserId);
    if (pendiUserId) this.views.delete(pendiUserId);
  }

  /** How many cards are being watched. For tests and for a log line. */
  get size(): number {
    return this.views.size;
  }

  /**
   * A cue arrived: this person's focus session changed somewhere.
   *
   * Everything about the new state is re-read from the server — the event
   * carries no payload, deliberately, and a bot that trusted one would be
   * rendering a guess.
   */
  async onFocusChanged(pendiUserId: string): Promise<void> {
    const view = this.views.get(pendiUserId);
    // Almost every cue is for somebody with no card on screen. Dropping them
    // here, before any work, is what makes a shared bus affordable.
    if (!view || !this.broker) return;

    if (this.expired(view.handle)) {
      // Past fifteen minutes an ephemeral card cannot be edited by anyone. It
      // heals itself: the next button press is a fresh interaction, which
      // redraws the card and registers a new handle.
      this.views.delete(pendiUserId);
      return;
    }

    try {
      const message = await this.draw(view);
      if (!message) return;
      const fingerprint = JSON.stringify(message);
      if (fingerprint === view.lastRender) return;
      await this.editor.edit(view.handle, message);
      view.lastRender = fingerprint;
      view.updatedAtMs = Date.now();
    } catch (err) {
      // A 401 means the token this read with is no longer good — revoked from
      // Settings, or the deployment's secret rotated. Telling the broker is not
      // optional politeness: a device-auth broker holds its grant until
      // something evicts it, so without this the next resolve hands back the
      // same dead session forever. Dropping the view is not enough, because the
      // view is not what is stale.
      if (isAuthLapse(err)) {
        await this.broker?.invalidate?.('discord', view.discordUserId);
      }
      // A card that cannot be edited is not worth an incident: the person can
      // still press a button, and the redraw that follows is authoritative.
      this.log.debug(`Live focus card not updated: ${String(err)}`);
      this.views.delete(pendiUserId);
    }
  }

  /** Re-read the session as that person and draw it. */
  private async draw(view: LiveView): Promise<DiscordMessage | null> {
    if (!this.broker) return null;
    // Fresh every time. An unlinked answer is the whole reason there is no
    // cache here: somebody who disconnected must stop being read on the very
    // next cue, not when a TTL happens to run out.
    const resolution = await this.broker.resolve('discord', view.discordUserId);
    if (!resolution.linked) return null;

    const api = new PendiClient({
      baseUrl: this.config.apiBaseUrl(),
      token: resolution.token,
      // The same deadline the command handlers get. A cue that never resolves
      // would otherwise hold this view's turn forever and stop the card
      // following the timer at all.
      fetch: withResponseDeadline(globalThis.fetch),
    });
    const live = await api.getLiveFocus();

    // No session is an empty 200, never a 404 (docs/BOT.md § "The live focus
    // timer") — so null here means the timer stopped, and the card says so
    // instead of freezing on its last frame.
    const reply = live ? renderFocus(live) : { text: copy.focus.none() };
    const rendered = await renderReply(
      reply,
      capabilitiesFor(view.ephemeral),
      this.runtimes.store,
    );
    return rendered.primary;
  }

  private expired(handle: LiveCardHandle): boolean {
    return handle.kind === 'webhook' && handle.expiresAtMs <= Date.now();
  }

  /**
   * Resolve a Discord identity to the Pendi user the bus keys cues by.
   *
   * Uncached, deliberately — see {@link broker}. This runs when a card is
   * registered or forgotten, which is once per `/focus` interaction, not per
   * cue.
   */
  private async pendiUserFor(
    discordUserId: string,
  ): Promise<string | undefined> {
    if (!this.broker) return undefined;
    try {
      const resolution = await this.broker.resolve('discord', discordUserId);
      // `pendiUserId` is optional on the resolution, and this map is keyed by
      // it: registering a view under `undefined` would collect every such
      // person into one entry and edit the wrong card. Absent means "cannot
      // key this", not "key it as nothing".
      return resolution.linked ? resolution.pendiUserId : undefined;
    } catch (err) {
      this.log.debug(`Could not resolve a live-card owner: ${String(err)}`);
      return undefined;
    }
  }

  /** Drop what nobody is looking at any more. */
  sweep(now: number = Date.now()): void {
    for (const [pendiUserId, view] of this.views) {
      if (now - view.updatedAtMs > IDLE_TTL_MS || this.expired(view.handle)) {
        this.views.delete(pendiUserId);
      }
    }
  }
}
