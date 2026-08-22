import { Injectable, Logger } from '@nestjs/common';
import {
  IntegrationLinkRepository,
  NotificationRepository,
  ProfileRepository,
} from '@pendi/data';
import { CommandsPublisher, toChatNudgeData } from '@pendi/events';
import {
  isChatNudgeExcluded,
  isQuietHoursExempt,
  isWithinQuietHours,
  NotificationQuietHours,
  resolveNotificationPrefs,
  type NotificationCategory,
  type OnboardingProfile,
} from '@pendi/types';
import type { ChatNudgeSink } from './chat-nudge.port';
import { localClock, resolveZone, type Zone } from './local-time';
import type { PushPayload } from './senders/sender';

/**
 * A notice Pendi has already decided to send, repeated into the chat accounts
 * the person connected. WHETHER anybody hears it was settled upstream; the three
 * gates below are the ones specific to this channel.
 *
 * **It publishes; it does not deliver.** A publish onto a topic exchange with no
 * bound queue is discarded by RabbitMQ without a word, so the number returned is
 * "identities handed to the bus" — hence `nudged` and never `delivered`.
 *
 * **It never throws.** Every failure means the same thing: no nudge, and the
 * inbox row that was already written stands.
 */
@Injectable()
export class BusChatNudgeSink implements ChatNudgeSink {
  private readonly log = new Logger(BusChatNudgeSink.name);

  constructor(
    private readonly links: IntegrationLinkRepository,
    private readonly commands: CommandsPublisher,
    private readonly notifications: NotificationRepository,
    private readonly profiles: ProfileRepository,
  ) {}

  async nudgeUsers(
    userIds: string[],
    payload: PushPayload,
    category: NotificationCategory,
  ): Promise<number> {
    try {
      return await this.fanOut(userIds, payload, category);
    } catch (e) {
      // A channel that fails silently AND invisibly is one nobody notices has
      // stopped working.
      this.log.warn(
        `Chat nudge fan-out failed for ${userIds.length} recipient(s): ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
      return 0;
    }
  }

  private async fanOut(
    userIds: string[],
    payload: PushPayload,
    category: NotificationCategory,
  ): Promise<number> {
    if (!userIds.length) return 0;

    // GATE 2 — the exclusion list. `billing` is the one category with no
    // `NotificationPrefs` key at all, and a category nobody can switch off must
    // not reach a channel whose only opt-out is disconnecting the account.
    if (isChatNudgeExcluded(category)) return 0;

    // GATE 1 — the channel switch, which `notifyUsers` never consults because it
    // is not a category. Opt-IN and defaulting to false: every account linked
    // before nudges existed was linked so the PERSON could ask the bot things.
    const stored = await this.notifications.getPrefsForUsers(userIds);
    const optedIn = userIds.filter(
      (id) => resolveNotificationPrefs(stored.get(id) ?? null).chatNudges,
    );
    if (!optedIn.length) return 0;

    const byUser = await this.links.listForUsers(optedIn);
    if (!byUser.size) return 0;

    const data = toChatNudgeData(payload.data);
    const quietable = !isQuietHoursExempt(category);

    let nudged = 0;
    let zoneless = 0;
    for (const [userId, links] of byUser) {
      const quiet = quietable ? await this.quietWindow(userId) : null;
      let profileZone: Zone | undefined;
      for (const link of links) {
        if (quiet) {
          // GATE 3 — quiet hours again, against a different clock: the caller's
          // pass used the zone a DEVICE reported, and somebody who linked a chat
          // account and never installed the app has no device row at all —
          // exactly the population this channel exists to reach.
          //
          // The link's own zone wins (captured from a real browser at approval),
          // with the profile as the lazy fallback. `!link.timezone` rather than
          // `=== undefined`, so an EMPTY STRING still reaches the profile
          // instead of falling straight through to fail-open; `profileZone`
          // caches the null answer too, so an unplaceable user is read once.
          if (!link.timezone && profileZone === undefined) {
            profileZone = resolveZone(await this.profileOf(userId));
          }
          const zone: Zone = link.timezone
            ? { kind: 'iana', id: link.timezone }
            : (profileZone ?? null);
          const clock = localClock(zone, Date.now());
          // Fail OPEN at every step: an unusable zone, and no zone on either
          // the link or the profile, all mean send.
          if (!clock.known) zoneless += 1;
          else if (isWithinQuietHours(quiet, clock.minutes)) continue;
        }
        this.commands.sendChatNudge({
          platform: link.platform,
          platformUserId: link.platformUserId,
          title: payload.title,
          body: payload.body,
          data,
        });
        nudged += 1;
      }
    }
    // Fail-open is invisible unless it is counted.
    if (zoneless) {
      this.log.warn(
        `Chat nudge quiet hours: ${zoneless} link(s) had no resolvable timezone; nudged regardless.`,
      );
    }
    return nudged;
  }

  /** Null covers both "no stored window" and "stored but disabled", so the
   *  caller's `if (quiet)` is the whole test. Unreadable prefs fail open, as
   *  everywhere else on this path. */
  private async quietWindow(
    userId: string,
  ): Promise<NotificationQuietHours | null> {
    const raw = await this.notifications
      .getQuietHours(userId)
      .catch(() => null);
    const parsed = NotificationQuietHours.safeParse(raw ?? {});
    if (!parsed.success || !parsed.data.enabled) return null;
    return parsed.data;
  }

  private profileOf(userId: string): Promise<OnboardingProfile | null> {
    return this.profiles.get(userId).catch(() => null);
  }
}
