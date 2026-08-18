// What happens between a nudge arriving off the queue and a DM existing.
//
// The controller next door owns the acknowledgement and nothing else; this owns
// the decisions, which are three:
//
// **Have I already said this?** The durable tier is at-least-once, so a
// redelivery after an ack that did not land is a second DM rather than a lost
// one. Where the sender set a collapse key it travels as `collapseTag`, and
// equal tags mean "the same notification" — the inbox already dedupes on the key
// it stands for, so a short suppression window against it is the sanctioned
// answer and not a dedupe of our own invention.
//
// **Can I reach this person at all?** Discord answers "no" for reasons that are
// not failures — they blocked the app, their settings forbid it — and it answers
// the same way for every subsequent nudge. Remembering the refusal briefly turns
// a repeated non-event into one warning, and keeps the bot from opening DM
// channels it has just been told it may not open, which is the behaviour
// Discord's own docs warn gets an app blocked from opening more.
//
// **Nothing else.** No database, no Pendi identity, no session: a nudge is
// addressed by platform identity and carries its own words, so delivering one
// needs neither the broker nor a token. That is what makes this the cheapest
// path in the process and the only one that works for somebody whose link has
// gone stale.
//
// Both memories are in-process and both forget on restart. That is stated rather
// than hidden: a forgotten collapse tag costs at most one duplicate DM inside
// the ten-minute TTL, and a forgotten refusal costs one wasted REST call. Neither
// is worth a database in a process whose whole design is not to have one.

import { Inject, Injectable, Logger } from '@nestjs/common';
import { CHAT_NUDGE_TTL_MS, type ChatNudgeEnvelope } from '@pendi/events';
import { capabilitiesFor, renderReply } from '../render/renderer';
import type { DiscordMessage } from '../render/renderer';
import { BotRuntimeService } from '../runtime/bot-runtime.service';
import { DiscordBotConfig } from '../config/discord-bot.config';
import { ExpiringSet } from './expiring-set';
import { nudgeReply } from './nudge-render';

/** What became of one attempted DM. `refused` and `unknownUser` are both
 *  terminal — neither is fixed by trying again — and they are separate because
 *  one is somebody's privacy setting and the other is a link pointing at a
 *  snowflake Discord has never heard of. */
export type DmOutcome = 'sent' | 'refused' | 'unknownUser';

/** Saying one thing to one person. A port, so every rule in this file can be
 *  tested without a gateway, a token or a real Discord account. */
export interface NudgeDm {
  send(platformUserId: string, message: DiscordMessage): Promise<DmOutcome>;
}

export const NUDGE_DM = 'NUDGE_DM';

/**
 * How long one collapse tag suppresses the next nudge carrying it.
 *
 * The queue's own TTL, and not a number of this file's choosing: past it the
 * broker has already dropped anything that could still be redelivered, so a
 * window any longer would only be suppressing genuinely new notices, and any
 * shorter would leave the redelivery it exists to catch.
 */
export const DEDUPE_WINDOW_MS = CHAT_NUDGE_TTL_MS;

/**
 * How long a refusal is believed before the bot tries that person again.
 *
 * A privacy setting can be changed at any moment, so this cannot be permanent —
 * it is a rate limiter on our side, not a record of anything. An hour is long
 * enough that a person receiving several nudges costs one refused call rather
 * than several, and short enough that somebody who fixes their settings is not
 * waiting on a process restart. Nothing is lost meanwhile: the inbox row was
 * written before the publish and every registered device already heard.
 */
export const UNDELIVERABLE_TTL_MS = 60 * 60 * 1000;

/** Ceilings on the two memories. Small on purpose — see {@link ExpiringSet}. */
export const MAX_REMEMBERED = 500;

/**
 * What a collapse tag is remembered UNDER — the recipient, then the tag.
 *
 * **A tag alone is not unique to a person, and treating it as one silently
 * mutes people.** A collapse key is the sender's way of saying "this is the same
 * notification", and several are built from no user id whatsoever: the media
 * release notice keys on `media-releases:<date>`, which is one string for the
 * entire deployment on a given day. Its digest is therefore identical for every
 * recipient, so a set keyed on the tag alone would deliver that nudge to
 * whichever person the queue happened to hand over first and suppress it for
 * everybody else — one DM sent, every other one dropped, nothing logged above
 * debug, and no way to tell it from a quiet day.
 *
 * The tag's contract is "equal tags mean the same notification", which is a
 * statement about the NOTICE and not about who is being told. Pairing it with
 * the recipient is what turns it into "the same notification, to the same
 * person" — the only question this suppression window is entitled to ask.
 *
 * A slash separates them: a snowflake is decimal digits and a tag is hex, so
 * neither alphabet can produce the separator and no two distinct pairs can
 * spell one key.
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

  /**
   * Deliver one nudge, or decide not to and say why.
   *
   * Never throws for a reason the caller could act on — the controller acks
   * whatever happens, because a nudge redelivered after its moment is a wrong
   * message rather than a late one. A transient failure is logged and dropped
   * here for the same reason.
   */
  async deliver(envelope: ChatNudgeEnvelope): Promise<void> {
    const to = envelope?.platformUserId?.trim();
    if (!to) {
      this.log.warn('Nudge with no platform user id — dropped.');
      return;
    }

    // The payload names its own platform so a consumer never has to parse its
    // routing key. One queue binds one key, so a mismatch means a publisher
    // addressed the wrong exchange — worth saying out loud, and worth not
    // delivering, since the words were written for somebody else's surface.
    if (envelope.platform !== 'discord') {
      this.log.warn(
        `Nudge for platform "${envelope.platform}" arrived on Discord's queue — dropped.`,
      );
      return;
    }

    // The second latch on the one category a person cannot switch off. The API
    // holds `billing` back (`CHAT_NUDGE_EXCLUDED`), so this can only fire if
    // that was bypassed — and the failure it prevents is the exact one
    // docs/BOT.md refuses: a subscription-charge DM at three in the morning in
    // a channel whose only opt-out is unlinking. Cheap, and it fails safe.
    if (envelope.data?.kind === 'billing') {
      this.log.warn(
        'A billing nudge reached the chat channel — dropped. It is excluded at the publisher; check CHAT_NUDGE_EXCLUDED.',
      );
      return;
    }

    // A nudge IS its words — the adapter adds a door and a verb, never a
    // sentence — so an envelope carrying neither has nothing to say, and a DM
    // containing only a button is worse than no DM.
    if (!envelope.title?.trim() && !envelope.body?.trim()) {
      this.log.warn('Nudge with no title and no body — dropped.');
      return;
    }

    // Asked before the collapse tag is recorded, on purpose: a person we cannot
    // reach today may be reachable in an hour, and marking the tag here would
    // suppress the repeat that finally gets through.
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
      // Claimed BEFORE the send, because deliveries genuinely interleave.
      //
      // Not for the crash case — this set is process memory and dies with the
      // process, so it defends nothing across a restart. What it defends is
      // CONCURRENCY: the broker hands over up to `NUDGE_PREFETCH` messages at
      // once, Nest dispatches each into its own handler, and `deliver` awaits
      // twice (drawing, then sending). Two messages carrying one tag can
      // therefore both be inside this method at the same time, and if the tag
      // were only written after a successful send, both would pass the check
      // above and both would DM. Claiming first closes that window.
      //
      // The claim is optimistic, so it is released below when the send fails in
      // a way that says nothing about whether the notice was wanted.
      this.delivered.add(tag);
    }

    let message: DiscordMessage;
    try {
      message = await this.draw(envelope);
    } catch (err) {
      // Nothing was said, so the claim is given back. It will very likely fail
      // to draw again — but a claim that outlives the attempt it stood for is a
      // notice suppressed by a bug rather than by a duplicate.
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
      // person, so the notice is finished rather than pending.
      //
      // **That choice is almost entirely inert, and is made for legibility
      // rather than effect.** The pause added below is checked first and lasts
      // six times longer than the dedupe window (60 minutes against 10), so a
      // second copy of this tag is stopped by the pause long before anything
      // looks at the claim. The single path where it could matter is
      // `undeliverable` losing this recipient to cap eviction — 500 other
      // unreachable people inside ten minutes — and then the claim is the only
      // thing left saying the notice was already answered. Releasing here would
      // be defensible too; keeping it means the set reads as "notices taken to a
      // conclusion" on every path rather than on most of them.
      this.undeliverable.add(to);
      // WARN rather than debug, and distinctly worded per outcome: a person who
      // opted into being spoken to and then hears nothing is invisible unless
      // this line exists. It names what is true and what happens next, so the
      // silence is explained rather than merely recorded.
      if (outcome === 'refused') {
        this.log.warn(
          `Discord refused a DM to ${to} (blocked, or DMs closed to this app). ` +
            'Their nudges are paused for an hour; the notice is already in their Pendi inbox and on their devices.',
        );
        return;
      }
      // Same pause, different cause — and this one does not heal on its own: a
      // snowflake Discord has never heard of will not start existing, so the
      // pause simply repeats hourly for as long as the link survives. The fix is
      // the LINK, not the retry, so the line says so and names where.
      this.log.warn(
        `Discord does not know user ${to} — this account's Discord link points at a snowflake that does not exist. ` +
          'Nudges to it are paused for an hour and will keep failing until the person reconnects Discord in Settings › Integrations.',
      );
    } catch (err) {
      // Transient: a rate limit, a 500, a socket. The claim is released, because
      // Discord said nothing about whether this notice was wanted — and a tag
      // held after a 429 is the next copy of the same notice being dropped
      // silently, for a reason that had already resolved itself.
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
      // so it is not ephemeral — the same answer `isEphemeral` gives for a
      // BotDM interaction, and the reason a nudge is a real message a person can
      // scroll back to tomorrow.
      capabilitiesFor(false),
      this.runtimes.store,
    );
    return rendered.primary;
  }
}
