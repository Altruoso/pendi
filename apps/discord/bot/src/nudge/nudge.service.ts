// What happens between a nudge arriving off the queue and a DM existing. The
// controller next door owns the acknowledgement; this owns three decisions.
//
// **Have I already said this?** The durable tier is at-least-once, so a
// redelivery after an ack that did not land is a second DM. `collapseTag`
// carries the sender's own key and equal tags mean "the same notification", so
// a short suppression window against it is the sanctioned answer rather than a
// dedupe of our own invention.
//
// **Can I reach this person at all?** Discord answers "no" for reasons that are
// not failures — blocked, DMs closed — and answers the same way for every
// subsequent nudge. Remembering the refusal briefly turns a repeated non-event
// into one warning, and keeps the bot from opening DM channels it has just been
// told it may not open, which **Discord's own docs warn gets an app blocked
// from opening more**.
//
// **Nothing else**: no database, no Pendi identity, no session. A nudge is
// addressed by platform identity and carries its own words, which is what makes
// this the only path that works for somebody whose link has gone stale.
//
// Both memories are in-process and forget on restart: a forgotten collapse tag
// costs at most one duplicate DM inside the TTL, a forgotten refusal one wasted
// REST call.

import { Inject, Injectable, Logger } from '@nestjs/common';
import { CHAT_NUDGE_TTL_MS, type ChatNudgeEnvelope } from '@pendi/events';
import { capabilitiesFor, renderReply } from '../render/renderer';
import type { DiscordMessage } from '../render/renderer';
import { BotRuntimeService } from '../runtime/bot-runtime.service';
import { DiscordBotConfig } from '../config/discord-bot.config';
import { ExpiringSet } from './expiring-set';
import { nudgeReply } from './nudge-render';

/** What became of one attempted DM. `refused` and `unknownUser` are both
 *  TERMINAL — neither is fixed by trying again — and separate because one is a
 *  privacy setting and the other a link pointing at a snowflake Discord has
 *  never heard of. */
export type DmOutcome = 'sent' | 'refused' | 'unknownUser';

/** Saying one thing to one person. A port, so every rule in this file is
 *  testable without a gateway, a token or a real Discord account. */
export interface NudgeDm {
  send(platformUserId: string, message: DiscordMessage): Promise<DmOutcome>;
}

export const NUDGE_DM = 'NUDGE_DM';

/** How long one collapse tag suppresses the next nudge carrying it. **The
 *  queue's own TTL, not a number of this file's choosing:** past it the broker
 *  has already dropped anything redeliverable, so longer suppresses genuinely
 *  new notices and shorter leaves the redelivery it exists to catch. */
export const DEDUPE_WINDOW_MS = CHAT_NUDGE_TTL_MS;

/** How long a refusal is believed before trying that person again. A privacy
 *  setting can change at any moment, so this is a rate limiter on our side and
 *  never a record of anything. Nothing is lost meanwhile: the inbox row was
 *  written before the publish and every registered device already heard. */
export const UNDELIVERABLE_TTL_MS = 60 * 60 * 1000;

/** Ceilings on the two memories. Small on purpose — see {@link ExpiringSet}. */
export const MAX_REMEMBERED = 500;

/**
 * What a collapse tag is remembered UNDER — the recipient, then the tag.
 *
 * **A tag alone is not unique to a person, and treating it as one silently
 * mutes people.** Several are built from no user id whatsoever: the media
 * release notice keys on `media-releases:<date>`, one string for the entire
 * deployment on a given day, so a set keyed on the tag alone delivers to
 * whichever person the queue hands over first and suppresses it for everybody
 * else — nothing logged above debug, and no way to tell it from a quiet day.
 *
 * The tag's contract is a statement about the NOTICE, not about who is being
 * told; pairing it with the recipient is what turns it into the question this
 * window is entitled to ask.
 *
 * A slash separates them: a snowflake is decimal digits and a tag is hex, so
 * neither alphabet can produce the separator and no two pairs spell one key.
 */
function dedupeKey(platformUserId: string, collapseTag: string): string {
  return `${platformUserId}/${collapseTag}`;
}

@Injectable()
export class NudgeService {
  private readonly log = new Logger(NudgeService.name);
  private readonly delivered = new ExpiringSet(
    DEDUPE_WINDOW_MS,
    MAX_REMEMBERED,
  );
  private readonly undeliverable = new ExpiringSet(
    UNDELIVERABLE_TTL_MS,
    MAX_REMEMBERED,
  );

  constructor(
    private readonly config: DiscordBotConfig,
    private readonly runtimes: BotRuntimeService,
    @Inject(NUDGE_DM) private readonly dm: NudgeDm,
  ) {}

  /** Deliver one nudge, or decide not to and say why. **Never throws for a
   *  reason the caller could act on**: the controller acks whatever happens,
   *  because a nudge redelivered after its moment is a wrong message rather
   *  than a late one. */
  async deliver(envelope: ChatNudgeEnvelope): Promise<void> {
    const to = envelope?.platformUserId?.trim();
    if (!to) {
      this.log.warn('Nudge with no platform user id — dropped.');
      return;
    }

    // One queue binds one key, so a mismatch means a publisher addressed the
    // wrong exchange — worth not delivering, since the words were written for
    // somebody else's surface.
    if (envelope.platform !== 'discord') {
      this.log.warn(
        `Nudge for platform "${envelope.platform}" arrived on Discord's queue — dropped.`,
      );
      return;
    }

    // The SECOND latch on the one category a person cannot switch off: the API
    // holds `billing` back (`CHAT_NUDGE_EXCLUDED`), so this only fires if that
    // was bypassed. What it prevents is what docs/BOT.md refuses — a
    // subscription-charge DM in a channel whose only opt-out is unlinking.
    if (envelope.data?.kind === 'billing') {
      this.log.warn(
        'A billing nudge reached the chat channel — dropped. It is excluded at the publisher; check CHAT_NUDGE_EXCLUDED.',
      );
      return;
    }

    // A nudge IS its words — the adapter adds a door and a verb, never a
    // sentence — so a DM containing only a button is worse than no DM.
    if (!envelope.title?.trim() && !envelope.body?.trim()) {
      this.log.warn('Nudge with no title and no body — dropped.');
      return;
    }

    // Asked BEFORE the collapse tag is recorded: a person we cannot reach today
    // may be reachable in an hour, and marking the tag here would suppress the
    // repeat that finally gets through.
    if (this.undeliverable.has(to)) {
      this.log.debug(`Nudge skipped: ${to} is not accepting DMs right now.`);
      return;
    }

    const tag =
      envelope.data?.collapseTag && dedupeKey(to, envelope.data.collapseTag);
    if (tag) {
      if (this.delivered.has(tag)) {
        this.log.debug(`Nudge collapsed: ${tag} was already delivered.`);
        return;
      }
      // Claimed BEFORE the send, and what it defends is CONCURRENCY rather
      // than a crash: the broker hands over up to `NUDGE_PREFETCH` messages at
      // once and `deliver` awaits twice, so two messages carrying one tag can
      // both be inside this method — and a tag written only after a successful
      // send lets both pass the check above and both DM.
      //
      // Optimistic, so it is released below where a send fails in a way that
      // says nothing about whether the notice was wanted.
      this.delivered.add(tag);
    }

    let message: DiscordMessage;
    try {
      message = await this.draw(envelope);
    } catch (err) {
      // Nothing was said, so the claim is given back: one that outlives the
      // attempt it stood for is a notice suppressed by a bug rather than by a
      // duplicate.
      this.release(tag);
      this.log.error(`Nudge could not be drawn: ${String(err)}`);
      return;
    }

    try {
      const outcome = await this.dm.send(to, message);
      if (outcome === 'sent') {
        this.log.debug(`Nudge delivered to ${to} (${envelope.data?.kind}).`);
        return;
      }
      // The claim STANDS for these two: Discord gave a final answer about this
      // person, so the notice is finished rather than pending. Almost entirely
      // inert — the pause added below is checked first and lasts six times
      // longer — and kept so the set reads as "notices taken to a conclusion"
      // on every path rather than most of them.
      this.undeliverable.add(to);
      // WARN rather than debug, and worded per outcome: somebody who opted into
      // being spoken to and then hears nothing is invisible without this line.
      if (outcome === 'refused') {
        this.log.warn(
          `Discord refused a DM to ${to} (blocked, or DMs closed to this app). ` +
            'Their nudges are paused for an hour; the notice is already in their Pendi inbox and on their devices.',
        );
        return;
      }
      // Same pause, different cause, and this one does not heal on its own: a
      // snowflake Discord has never heard of will not start existing. The fix
      // is the LINK, not the retry, so the line says so and names where.
      this.log.warn(
        `Discord does not know user ${to} — this account's Discord link points at a snowflake that does not exist. ` +
          'Nudges to it are paused for an hour and will keep failing until the person reconnects Discord in Settings › Integrations.',
      );
    } catch (err) {
      // Transient: a rate limit, a 500, a socket. The claim is released because
      // Discord said nothing about whether the notice was wanted, and a tag
      // held after a 429 drops the next copy for a reason already resolved.
      this.release(tag);
      this.log.warn(`Nudge to ${to} failed: ${String(err)}`);
    }
  }

  /** Give back an optimistic collapse claim that never became a delivery. */
  private release(tag: string | undefined): void {
    if (tag) this.delivered.delete(tag);
  }

  /** The envelope as one Discord message. `degrade` runs exactly once, inside
   *  `renderReply`, on the whole tree — the adapter's single fold. */
  private async draw(envelope: ChatNudgeEnvelope): Promise<DiscordMessage> {
    const reply = nudgeReply(envelope, this.config.webOrigin());
    const rendered = await renderReply(
      reply,
      // A DM with this bot is the one Discord context with nobody else in it,
      // so it is not ephemeral — the same answer `isEphemeral` gives, and the
      // reason a nudge is a real message somebody can scroll back to tomorrow.
      capabilitiesFor(false),
      this.runtimes.store,
    );
    return rendered.primary;
  }
}
