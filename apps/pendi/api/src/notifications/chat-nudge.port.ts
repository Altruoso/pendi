import type { NotificationCategory } from '@pendi/types';
import type { PushPayload } from './senders/sender';

/**
 * DI token for the sink that carries a notice to a person's LINKED CHAT
 * ACCOUNTS, beside the devices it is already going to.
 *
 * **This is a delivery channel, not a second notification system.** Everything
 * that decides WHETHER somebody hears a thing — the category, their per-category
 * preference, the dedupe, the inbox row — happens once, in
 * `NotificationsService.notifyUsers`, and is transport-agnostic by construction.
 * A chat identity only enters the picture at the point where that method fans
 * out to devices and a Discord DM has no `device_token` row to be found in. So
 * the seam sits exactly there, downstream of every decision and upstream of
 * nothing.
 *
 * **Why a port rather than a method.** The fan-out needs three things
 * `NotificationsService` has no business holding: the integration-link
 * repository (user → platform identities), the durable bus publisher, and a
 * second quiet-hours judgement against a zone that does not come from a device.
 * Behind a token, a deployment with no chat adapter binds
 * {@link NOOP_CHAT_NUDGE_SINK} and the notifier is unchanged; this is the same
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
 * preference and the caller's quiet-hours pass. Never the raw audience: a person
 * who muted a category has muted it everywhere, and a channel that re-derived
 * that decision for itself would be exactly the parallel system this seam exists
 * to avoid.
 *
 * `payload` is the same {@link PushPayload} every device sender receives, so the
 * chat copy and the push copy cannot drift. It is NARROWED before it reaches the
 * wire — `toChatNudgeData` in `@pendi/events` — because the push bag carries
 * `actorId` and the ids that join two nudges back to one person.
 *
 * `category` is passed because the sink has two decisions of its own that the
 * caller cannot make for it, both below.
 *
 * Returns the number of chat IDENTITIES the notice was handed to the bus for —
 * identities and not people, because one person may have linked more than one
 * platform and each is a message that will be said. Zero is the ordinary answer:
 * most users have linked nothing, and the switch is opt-in besides.
 *
 * Never rejects. Implementations swallow their own failures (a bus outage must
 * not break the request that decided to notify), and the caller still guards
 * with `.catch()` — a port is a contract, not an enforcement.
 */
export interface ChatNudgeSink {
  nudgeUsers(
    userIds: string[],
    payload: PushPayload,
    category: NotificationCategory,
  ): Promise<number>;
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

/**
 * Which of the two a deployment gets, mirroring `pickUserCueSink` next door.
 *
 * A blank or whitespace-only `RABBITMQ_URL` is no broker at all — compose
 * interpolates an unset variable to the empty string, so "the key is present"
 * is never the question worth asking. With no broker every publish would
 * no-op anyway (`CommandsPublisher` holds a null client), so this buys clarity
 * rather than correctness: a deployment with no bus resolves the constant
 * above, and the reads the real sink makes — prefs, links, profiles — are never
 * paid for by an installation that could not have delivered anything.
 */
export const pickChatNudgeSink = (
  rabbitUrl: string | undefined | null,
  bus: ChatNudgeSink,
  noop: ChatNudgeSink,
): ChatNudgeSink => (rabbitUrl?.trim() ? bus : noop);

/*
 * ─────────────────────────────────────────────────────────────────────────────
 * What fills this, and the rules it keeps
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * `BusChatNudgeSink` (./chat-nudge.sink.ts) is the real implementation, bound
 * through {@link pickChatNudgeSink} in `notifications.module.ts`. It resolves
 * each allowed user's `IntegrationLink`s in ONE batched read
 * (`IntegrationLinkRepository.listForUsers` — `DbModule` is `@Global()`, so the
 * repository is injectable anywhere) and publishes one `ChatNudgeEnvelope` per
 * surviving link through `CommandsPublisher.sendChatNudge`.
 *
 * WHERE THE CALL GOES, precisely. Inside `notifyUsers`, after the `allowed` list
 * is complete and after the `if (!allowed.length)` early return — and BEFORE the
 * `if (!tokens.length) return …` one. That second guard is a trap: it returns
 * the moment nobody in the batch has a registered device, which is the exact
 * population most likely to be reachable only through a chat account. A chat
 * fan-out placed after it would work in testing and silently skip every
 * device-less user in production. **That return carries `nudged`** — being
 * optional, a dropped count would be invisible rather than a type error, and it
 * would go missing for precisely the population this exists to serve.
 *
 * WHAT IT MAY NOT TOUCH: the order above it. Preference suppression and the
 * inbox write happen first and stay first.
 *
 * ── Three gates the sink owns, and nobody else can ──────────────────────────
 *
 * 1. THE CHANNEL SWITCH. `NotificationPrefs.chatNudges` is opt-IN and defaults
 *    to false. The caller does not consult it — it is not a category, and
 *    `notifyUsers` only ever reads `prefs[category]` — so a sink that forgot it
 *    would speak first to everyone who ever linked an account to run a command.
 *    Read for the whole batch through `getPrefsForUsers`.
 *
 * 2. THE EXCLUSION LIST. `isChatNudgeExcluded(category)` withholds `billing`
 *    whatever the switch says, because it is the one category with no
 *    `NotificationPrefs` key at all. Checked once for the batch, before any
 *    read, and answers 0.
 *
 * 3. QUIET HOURS, AGAIN, AGAINST A DIFFERENT CLOCK. The caller's hold is real
 *    but DEVICE-DERIVED: zones come from `device_token` rows
 *    (`timezonesForUsers`), so a person who linked Discord and never installed
 *    the app has no zone, is never held, and would receive every nudge at 4am
 *    forever. That is not a hypothetical population — it is the one this channel
 *    exists to reach.
 *
 *    The answer is already in the data: `IntegrationLink.timezone` is captured
 *    from the browser at approval time, per link, for exactly these people. So
 *    the sink judges quiet hours itself, per link, against that zone — falling
 *    back to the profile's zone for a link that captured none — and skips the
 *    check entirely for `isQuietHoursExempt(category)` as the caller does. It
 *    fails OPEN at every step, matching `isQuietNow`: an unusable zone, no zone
 *    on the link and none on the profile, all mean send, because silently
 *    swallowing somebody's notifications is the worse failure. A link held this
 *    way is simply not nudged — the inbox row is already written, and `nudged`
 *    does not count it.
 */
