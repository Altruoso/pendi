import type { PushPayload } from './senders/sender';

/**
 * DI token for the sink that carries a notice to a person's LINKED CHAT
 * ACCOUNTS, beside the devices it is already going to.
 *
 * **This is a delivery channel, not a second notification system.** Everything
 * that decides WHETHER somebody hears a thing — the category, their per-category
 * preference, quiet hours, the dedupe, the inbox row — happens once, in
 * `NotificationsService.notifyUsers`, and is transport-agnostic by construction.
 * A chat identity only enters the picture at the point where that method fans
 * out to devices and a Discord DM has no `device_token` row to be found in. So
 * the seam sits exactly there, downstream of every decision and upstream of
 * nothing.
 *
 * **Why a port rather than a method.** The fan-out needs two things
 * `NotificationsService` has no business holding: the integration-link
 * repository (user → platform identities) and the durable bus publisher. Behind
 * a token, a deployment with no chat adapter binds {@link NOOP_CHAT_NUDGE_SINK}
 * and the notifier is unchanged and untestable-differently; this is the same
 * shape `USER_CUE_SINK` uses in `../realtime/user-cue.port.ts`, for the same
 * reason.
 *
 * No existing caller of `notifyUser`/`notifyUsers` learns anything. They pass a
 * payload and a category, as they always did.
 */
export const CHAT_NUDGE_SINK = Symbol('CHAT_NUDGE_SINK');

/**
 * The one method the notifier needs, and the whole contract.
 *
 * `userIds` is the ALLOWED set — the recipients that survived the per-category
 * preference and are not being held by quiet hours. Never the raw audience: a
 * person who muted a category has muted it everywhere, and a channel that
 * re-derived that decision for itself would be exactly the parallel system this
 * seam exists to avoid.
 *
 * `payload` is the same {@link PushPayload} every device sender receives, so
 * the chat copy and the push copy cannot drift; `data.kind` and `data.entityId`
 * travel with it and the ADAPTER decides what to draw from them.
 *
 * Returns the number of chat IDENTITIES the notice was handed to the bus for —
 * counting identities and not people, because one person may have linked more
 * than one platform and each is a message that will be said. Zero is the
 * ordinary answer: most users have linked nothing.
 *
 * Never rejects. Implementations swallow their own failures (a bus outage must
 * not break the request that decided to notify), and the caller still guards
 * with `.catch()` — a port is a contract, not an enforcement.
 */
export interface ChatNudgeSink {
  nudgeUsers(userIds: string[], payload: PushPayload): Promise<number>;
}

/**
 * The default binding: a deployment with no chat adapter, or none configured.
 *
 * Not a test double — this is what most deployments run forever, which is why it
 * answers 0 rather than throwing "not implemented".
 */
export const NOOP_CHAT_NUDGE_SINK: ChatNudgeSink = {
  nudgeUsers: async () => 0,
};

/*
 * ─────────────────────────────────────────────────────────────────────────────
 * The hole this leaves, and the two rules for filling it
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * A real implementation resolves each allowed user's `IntegrationLink`s
 * (`IntegrationLinkRepository.listForUser`, injectable anywhere — `DbModule` is
 * `@Global()` and exports it) and publishes one `ChatNudgeEnvelope` per link
 * through `CommandsPublisher.sendChatNudge`. `NotificationsModule` then binds
 * this token to it — under a `useFactory` that falls back to the no-op when no
 * broker is configured, mirroring `pickUserCueSink` — instead of to the constant
 * above.
 *
 * WHERE THE CALL GOES, precisely. Inside `notifyUsers`, after the `allowed` list
 * is complete and after the `if (!allowed.length)` early return — and BEFORE the
 * `if (!tokens.length) return …` one. That second guard is a trap: it returns
 * the moment nobody in the batch has a registered device, which is the exact
 * population most likely to be reachable only through a chat account. A chat
 * fan-out placed after it would work in testing and silently skip every
 * device-less user in production.
 *
 * WHAT IT MAY NOT TOUCH: the order above it. Preference suppression, the quiet
 * hours hold, and the inbox write happen first and stay first. A held user is
 * held on every channel — a quiet-hours window that silences a phone and then
 * sends a Discord DM at 3am is not a delivery channel, it is a bug with a
 * feature's name.
 */
