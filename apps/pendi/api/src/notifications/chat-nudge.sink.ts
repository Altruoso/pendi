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
 * The real {@link ChatNudgeSink}: a notice Pendi has already decided to send,
 * repeated into the chat accounts the person connected.
 *
 * Everything about WHETHER somebody hears this was settled upstream, in
 * `NotificationsService.notifyUsers`, and the `userIds` handed here are what
 * survived it. This class adds only the three judgements that are specific to
 * the channel and that the notifier has no way to make — the opt-in, the
 * exclusion, and a second quiet-hours pass against a clock that does not come
 * from a device — resolves each survivor to their platform identities, and hands
 * one envelope per identity to the durable bus.
 *
 * **It publishes; it does not deliver.** `CommandsPublisher.sendChatNudge`
 * returns nothing, and cannot: a publish onto a topic exchange with no bound
 * queue is discarded by RabbitMQ without a word. So the number this returns is
 * "identities handed to the bus", which is why `DeliveryOutcome` keeps it in
 * `nudged` and never in `delivered`.
 *
 * **It never throws.** A broker outage, an unreadable prefs blob, a database
 * blip — none of them may break the request that decided to notify somebody, and
 * every one of them means the same thing here: no nudge, and the inbox row that
 * was already written stands.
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
      // The contract is "never rejects", and the caller guards too — but a
      // channel that fails silently AND invisibly is one nobody ever notices
      // has stopped working.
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

    // GATE 2 — the exclusion list, once for the whole batch. `billing` is the
    // one category with no `NotificationPrefs` key at all, and a category
    // nobody can switch off must not reach a channel whose only opt-out is
    // disconnecting the account. Checked first because it is the cheapest and
    // the most absolute: no read below it can change the answer.
    if (isChatNudgeExcluded(category)) return 0;

    // GATE 1 — the channel switch. `notifyUsers` never consults `chatNudges`:
    // it is not a category, and that method only ever reads `prefs[category]`.
    // Opt-IN and defaulting to false, so absent means silent — which is the
    // whole point, since every account linked before nudges existed was linked
    // so the PERSON could ask the bot things.
    const stored = await this.notifications.getPrefsForUsers(userIds);
    const optedIn = userIds.filter(
      (id) => resolveNotificationPrefs(stored.get(id) ?? null).chatNudges,
    );
    if (!optedIn.length) return 0;

    const byUser = await this.links.listForUsers(optedIn);
    if (!byUser.size) return 0;

    // Narrowed ONCE for the batch: `toChatNudgeData` is an allowlist copy, and
    // the envelope is identical for every identity it goes to.
    const data = toChatNudgeData(payload.data);
    const quietable = !isQuietHoursExempt(category);

    let nudged = 0;
    let zoneless = 0;
    for (const [userId, links] of byUser) {
      // Read the window once per person, not once per link, and only for a
      // category that can be held at all.
      const quiet = quietable ? await this.quietWindow(userId) : null;
      let profileZone: Zone | undefined;
      for (const link of links) {
        if (quiet) {
          // GATE 3 — quiet hours, again, against a different clock. The
          // caller's pass used the zone a DEVICE reported, and somebody who
          // linked a chat account and never installed the app has no device row
          // and so could never be held by it: exactly the population this
          // channel exists to reach, receiving everything at 4am forever.
          //
          // The link's own zone is preferred over the profile's — it was
          // captured from a real browser at approval, and the port asks for a
          // judgement PER LINK. The profile is the fallback for a link that
          // captured none (the field is optional), resolved lazily so the
          // ordinary case costs no extra read.
          // `!link.timezone` rather than `=== undefined`, so the same test
          // decides both lines below: a link carrying an empty string is a link
          // with no zone, and must reach the profile rather than skipping
          // straight to fail-open. `profileZone` caches across this person's
          // links INCLUDING the null answer, so an unplaceable user is read
          // once, not once per link.
          if (!link.timezone && profileZone === undefined) {
            profileZone = resolveZone(await this.profileOf(userId));
          }
          const zone: Zone = link.timezone
            ? { kind: 'iana', id: link.timezone }
            : (profileZone ?? null);
          const clock = localClock(zone, Date.now());
          // Fail OPEN at every step, matching `isQuietNow`: an unusable zone,
          // no zone on the link and none on the profile, all mean send.
          // Silently swallowing somebody's notifications is the worse failure.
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
    // Same accounting the device path keeps for the same reason: fail-open is
    // invisible unless it is counted.
    if (zoneless) {
      this.log.warn(
        `Chat nudge quiet hours: ${zoneless} link(s) had no resolvable timezone; nudged regardless.`,
      );
    }
    return nudged;
  }

  /**
   * The person's quiet window, or null when there is nothing to enforce.
   *
   * Null covers both "no stored window" and "stored but disabled", so the
   * caller's `if (quiet)` is the whole test and a user who never opened the
   * setting costs no per-link work. Unreadable prefs fail open, as everywhere
   * else on this path.
   */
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
