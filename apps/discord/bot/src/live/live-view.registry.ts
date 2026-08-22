// Keeping a drawn focus card honest: a focus timer is one row on the server, so
// a card drawn here goes stale the moment somebody pauses on their phone.
//
// **Nothing ticks.** The countdown is a Discord timestamp the CLIENT renders,
// so a running timer costs zero edits per second and an edit happens only when
// the SESSION changed, which the event bus says.
//
// What it holds is deliberately thin — which message to edit, for whom, and
// what it last looked like. No session state, no plan, no to-dos: a bot that
// caches domain state writes the past back over the present.
//
// **Single instance.** The map is in memory, so a card registered on one
// process is invisible to another — the same assumption the pending store and
// the session cache make, and a real constraint on scaling horizontally: two
// replicas each see every `focus.changed` and each edit only the cards they
// drew, so a person's card stops updating if their replica goes away. The fix
// is a shared store behind this interface, not a second copy of this map.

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

/** Where a live card lives, and how long we can still reach it. Two kinds
 *  because Discord has two: an ephemeral reply exists only inside the
 *  interaction that made it and is editable for fifteen minutes through that
 *  webhook, after which it is unreachable forever; a DM's message is real and
 *  editable for as long as it exists. */
export type LiveCardHandle =
  | { kind: 'rest'; channelId: string; messageId: string }
  | { kind: 'webhook'; token: string; messageId: string; expiresAtMs: number };

/** Editing one drawn card. A port, so the registry's rules are testable without
 *  a gateway connection or a real webhook. */
export interface LiveCardEditor {
  edit(handle: LiveCardHandle, message: DiscordMessage): Promise<void>;
}

export const LIVE_CARD_EDITOR = 'LIVE_CARD_EDITOR';

/** An untouched card is dropped after this long: somebody who started a timer
 *  three hours ago and never came back is not watching this message. */
export const IDLE_TTL_MS = 3 * 60 * 60 * 1000;
/** How often the sweep runs. Cheap, and never on the hot path. */
export const SWEEP_INTERVAL_MS = 60 * 60 * 1000;

interface LiveView {
  discordUserId: string;
  ephemeral: boolean;
  handle: LiveCardHandle;
  /** The last message we drew: two cues producing the same card cost one edit,
   *  not two. */
  lastRender: string;
  updatedAtMs: number;
}

@Injectable()
export class LiveViewRegistry implements OnModuleDestroy {
  private readonly log = new Logger(LiveViewRegistry.name);
  private readonly views = new Map<string, LiveView>();
  /**
   * The broker, asked directly — **with no cache of its own in front of it.**
   *
   * A cache here has no unlink hook: `ctx.unlink()` is bound to the RUNTIME's
   * cache, so after somebody disconnected this one would go on holding a valid
   * token and go on editing their focus card for up to fourteen minutes,
   * reading a live session from an account they had just severed.
   *
   * Sharing the runtime's cache needs a `@pendi/bot-core` contract change to
   * expose it. Until then a mint per cue is affordable, because `focus.changed`
   * fires on explicit actions only.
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

  /** Watch a card that was just drawn for this person. **One card per person:**
   *  a new run REPLACES the handle, because two would both be edited on every
   *  cue and the older is a message already scrolled past. */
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

  /** How many cards are being watched. */
  get size(): number {
    return this.views.size;
  }

  /** A cue arrived: this person's focus session changed somewhere. Everything
   *  is RE-READ from the server — the event carries no payload, deliberately,
   *  and a bot that trusted one would be rendering a guess. */
  async onFocusChanged(pendiUserId: string): Promise<void> {
    const view = this.views.get(pendiUserId);
    // Almost every cue is for somebody with no card on screen, and dropping
    // them before any work is what makes a shared bus affordable.
    if (!view || !this.broker) return;

    if (this.expired(view.handle)) {
      // Past fifteen minutes an ephemeral card cannot be edited by anyone. It
      // heals itself: the next button press is a fresh interaction.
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
      // A 401 means the token is no longer good, and telling the BROKER is not
      // optional politeness: a device-auth broker holds its grant until
      // something evicts it, so the next resolve hands back the same dead
      // session forever. Dropping the view is not enough — the view is not
      // what is stale.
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
    // Fresh every time: somebody who disconnected must stop being read on the
    // very NEXT cue, not when a TTL happens to run out.
    const resolution = await this.broker.resolve('discord', view.discordUserId);
    if (!resolution.linked) return null;

    const api = new PendiClient({
      baseUrl: this.config.apiBaseUrl(),
      token: resolution.token,
      // The same deadline the command handlers get: a cue that never resolves
      // otherwise holds this view's turn forever.
      fetch: withResponseDeadline(globalThis.fetch),
    });
    const live = await api.getLiveFocus();

    // No session is an empty 200, never a 404 (docs/BOT.md § "The live focus
    // timer"), so null means the timer STOPPED and the card says so instead of
    // freezing on its last frame.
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

  /** Resolve a Discord identity to the Pendi user the bus keys cues by.
   *  Uncached, deliberately — see {@link broker}. Runs once per `/focus`
   *  interaction, never per cue. */
  private async pendiUserFor(
    discordUserId: string,
  ): Promise<string | undefined> {
    if (!this.broker) return undefined;
    try {
      const resolution = await this.broker.resolve('discord', discordUserId);
      // `pendiUserId` is optional and this map is KEYED by it: registering a
      // view under `undefined` collects every such person into one entry and
      // edits the wrong card. Absent means "cannot key this".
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
