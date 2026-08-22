import type { NotificationCategory } from '@pendi/types';
import type { PushPayload } from './senders/sender';

/** A delivery channel, not a second notification system: every WHETHER decision
 *  stays in `NotificationsService.notifyUsers`. */
export const CHAT_NUDGE_SINK = Symbol('CHAT_NUDGE_SINK');

/**
 * `userIds` must be the ALLOWED set — recipients that already survived the
 * per-category preference and the caller's quiet-hours pass — never the raw
 * audience. Returns chat IDENTITIES reached, not people, and zero is the
 * ordinary answer. Never rejects: a bus outage must not break the request that
 * decided to notify.
 */
export interface ChatNudgeSink {
  nudgeUsers(
    userIds: string[],
    payload: PushPayload,
    category: NotificationCategory,
  ): Promise<number>;
}

/** What most deployments run forever, hence 0 rather than "not implemented". */
export const NOOP_CHAT_NUDGE_SINK: ChatNudgeSink = {
  nudgeUsers: async () => 0,
};

/** A blank `RABBITMQ_URL` is no broker at all: compose interpolates an unset
 *  variable to the empty string, so presence is never the question. */
export const pickChatNudgeSink = (
  rabbitUrl: string | undefined | null,
  bus: ChatNudgeSink,
  noop: ChatNudgeSink,
): ChatNudgeSink => (rabbitUrl?.trim() ? bus : noop);

/*
 * The call belongs BEFORE `notifyUsers`' `if (!tokens.length) return …` guard.
 * That guard returns the moment nobody in the batch has a registered device —
 * the exact population reachable only through a chat account — so a fan-out
 * after it works in testing and skips every device-less user in production.
 *
 * The sink then judges quiet hours a SECOND time, per link, because the caller's
 * hold is device-derived: somebody who linked a chat account and never installed
 * the app has no zone, and would be nudged at 4am forever.
 */
