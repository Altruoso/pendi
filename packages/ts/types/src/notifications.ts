// Push notifications across a person's devices: registration, categories,
// quiet hours, and the payload a notice carries.
//
// Category design, the defaults table and the quiet-hours rules are argued in
// docs/NOTIFICATIONS.md; transports and credentials in
// docs/NOTIFICATIONS_SETUP.md.

import { z } from "zod";

// ── Push notifications (multi-device: FCM / APNs / Web Push) ──────────────────
// One user can register many devices; a notification broadcasts to all of them.
// fcm = Android, apns = iOS, webpush = browser (VAPID + service worker). Each
// transport is independent and optional (gated by server env). Stale tokens are
// pruned automatically on a permanent send failure.

export const PushTransport = z.enum(["fcm", "apns", "webpush"]);
export type PushTransport = z.infer<typeof PushTransport>;

export const DevicePlatform = z.enum(["android", "ios", "web", "desktop"]);
export type DevicePlatform = z.infer<typeof DevicePlatform>;

/** A Web Push subscription (endpoint + the two keys the browser exposes). */
export const WebPushSubscription = z.object({
  endpoint: z.url(),
  p256dh: z.string(),
  auth: z.string(),
});
export type WebPushSubscription = z.infer<typeof WebPushSubscription>;

/** Register/refresh a device for push. fcm/apns carry `token`; webpush carries
 *  `subscription`. Idempotent server-side (keyed by token/endpoint). */
export const RegisterDeviceRequest = z
  .object({
    transport: PushTransport,
    platform: DevicePlatform,
    deviceId: z.string().optional(),
    token: z.string().optional(),
    subscription: WebPushSubscription.optional(),
    /** The device's IANA zone (`Intl…resolvedOptions().timeZone`) — the one
     *  reliable way to know a user's wall clock, and what quiet hours and
     *  time-of-day sends are judged in. See docs/NOTIFICATIONS.md §"Quiet
     *  hours". */
    timezone: z.string().optional(),
  })
  .refine((v) => (v.transport === "webpush" ? !!v.subscription : !!v.token), {
    message: "token required for fcm/apns; subscription required for webpush",
  });
export type RegisterDeviceRequest = z.infer<typeof RegisterDeviceRequest>;

/** Drop a device (logout / unsubscribe). fcm/apns pass `token`, webpush `endpoint`. */
export const UnregisterDeviceRequest = z
  .object({
    token: z.string().optional(),
    endpoint: z.string().optional(),
  })
  .refine((v) => !!v.token || !!v.endpoint, {
    message: "token or endpoint required",
  });
export type UnregisterDeviceRequest = z.infer<typeof UnregisterDeviceRequest>;

/** What a user can be notified about. One key per switch a person can throw
 *  alone, which is why `circleMessages` is split from `messages` and `projects`
 *  from both; per-key defaults live on {@link NotificationPrefs}. See
 *  docs/NOTIFICATIONS.md §"A category is a thing a person can silence on its
 *  own". */
export const NotificationCategory = z.enum([
  "messages",
  "circleMessages",
  "friendRequests",
  "circleInvites",
  "stories",
  "projects",
  "planTogether",
  "reminders",
  "planBlocks",
  "dayBrief",
  "mediaReleases",
  // A practice the user set up and has not come back to. Pendi picks the
  // moment, so it is opt-IN and quiet hours may hold it — see
  // {@link NotificationPrefs.rhythms} for why it is its own key rather than a
  // corner of `reminders` or `dayBrief`. It has NO row on the settings screen
  // yet, deliberately: nothing publishes a rhythm nudge, and the change that
  // starts sending them adds the row in the same breath.
  "rhythms",
  "comparisons",
  // Billing/pre-charge notices. Intentionally NOT a key in NotificationPrefs —
  // a subscription charge reminder is legally required, so it is never
  // user-suppressible (the sender treats a missing pref key as "always on").
  "billing",
]);
export type NotificationCategory = z.infer<typeof NotificationCategory>;

/**
 * Per-category opt-outs, plus one CHANNEL switch. A key missing from the stored
 * blob falls back to the default below — ON where another PERSON acts toward the
 * user (or the user set the cue themselves), OFF for anything Pendi initiates.
 * See docs/NOTIFICATIONS.md §"Defaults are a decision about people who never
 * opened the screen".
 *
 * Every key here but one is a category; `chatNudges` is not. It answers "may this
 * arrive in my chat account", which cuts ACROSS categories the way quiet hours
 * does. Quiet hours earned its own record for that reason, and this one did not,
 * because it is a single boolean that belongs on the same screen as the switches
 * it qualifies — but the distinction is real, and `NotificationCategory` is
 * deliberately NOT derived from these keys.
 *
 * Read stored prefs through {@link resolveNotificationPrefs}, never
 * `NotificationPrefs.parse`: `circleMessages` was split out of `messages` after
 * launch, so a blob with `messages: false` and no `circleMessages` means the
 * user silenced BOTH.
 */
export const NotificationPrefs = z.object({
  messages: z.boolean().default(true),
  circleMessages: z.boolean().default(true),
  friendRequests: z.boolean().default(true),
  circleInvites: z.boolean().default(true),
  stories: z.boolean().default(true),
  projects: z.boolean().default(true),
  planTogether: z.boolean().default(true),
  /** The user authored the reminder and picked its instant: that IS consent. */
  reminders: z.boolean().default(true),
  /** Opt-IN, and opt-in again per block. */
  planBlocks: z.boolean().default(false),
  /** Opt-IN: a daily note must be invited. */
  dayBrief: z.boolean().default(false),
  /** Opt-IN: a content broadcast, so no existing user is ever retroactively
   *  enrolled by a schema default. */
  mediaReleases: z.boolean().default(false),
  /**
   * Opt-IN: Pendi noticing a practice has gone quiet and saying so.
   *
   * **Its own key rather than a corner of an existing one**, because a
   * category is "a thing a person can silence on its own" and every neighbour
   * would cost the user something else. `reminders` is default-ON and
   * quiet-hours exempt on the stated grounds that the user picked the instant —
   * which is the one thing that is NOT true here, so borrowing it would enrol
   * every existing account into a 3am nudge nobody asked for. `planBlocks` is
   * exempt only because every row in its queue is individually flagged, and a
   * rhythm has no such per-row flag. `dayBrief` and `mediaReleases` are the
   * right SHAPE (opt-in, Pendi-initiated) but wrong subject: wanting a morning
   * note, or a release roll-up, is not asking to be told about a lapsed
   * practice, and folding them together rebuilds the `messages` /
   * `circleMessages` split that cost this file a migration function.
   *
   * ABSENT means `false`, and that is load-bearing: Pendi picks this moment
   * entirely on its own, so the default is the retroactive-consent decision for
   * every account that predates it (docs/NOTIFICATIONS.md §"Defaults are a
   * decision about people who never opened the screen").
   *
   * **Not to be confused with the in-app `rhythmNudge` pref** (`Prefs`, in
   * `@pendi/app-core`'s `prefs.svelte.ts`), which defaults ON and gates a quiet
   * "pick it back up" row on a surface the user is already looking at. This key
   * governs Pendi reaching OUT — a device push, an inbox row, a DM. Two
   * different asks, two different defaults; neither reads the other. That pref
   * already renders a switch on the notifications settings screen ("Pick-it-
   * back-up nudges"), so the two will sit on one page and the copy has to tell
   * them apart.
   *
   * No settings row for THIS key yet, and that is deliberate rather than
   * pending: nothing publishes a rhythm nudge, so a switch here would silence
   * something nobody sends. The change that starts sending them adds the row.
   */
  rhythms: z.boolean().default(false),
  /** ON, like `friendRequests`: another PERSON is inviting you into something. */
  comparisons: z.boolean().default(true),
  /**
   * May a notice also be said in a chat account this person has linked? Opt-IN,
   * and the only key here that is a CHANNEL rather than a category.
   *
   * ABSENT from a stored blob means `false`, and that is the whole point: every
   * account linked before this key existed connected a bot so the PERSON could
   * ask it things, and nobody consented to being spoken to first by connecting
   * one. A `.default(true)` would have enrolled all of them retroactively, which
   * is the failure `mediaReleases` is defaulted OFF to avoid — with the added
   * sting that the only opt-out a person who never finds this screen has is
   * unlinking the account they wanted for something else.
   *
   * It gates the channel, never the notice: a category that is on still reaches
   * every device, still writes its inbox row, and is simply not repeated into a
   * DM. And it is not a licence — {@link CHAT_NUDGE_EXCLUDED} still withholds
   * what must not go there whatever this says.
   */
  chatNudges: z.boolean().default(false),
});
export type NotificationPrefs = z.infer<typeof NotificationPrefs>;

/**
 * Change some categories and leave the rest alone — the shape that makes
 * "absent" actually absent. NOT `NotificationPrefs.partial()`, which leaves the
 * `.default()`s firing: a one-category patch would parse back every key,
 * and `setPrefs` (which layers what it is handed over what is stored) would
 * answer for every other category on the user's behalf, unrepairably — a
 * written `true` is indistinguishable from a chosen one.
 *
 * `unwrap()` peels the `.default()` off each field, and deriving the shape from
 * `NotificationPrefs.shape` makes a new category patchable the day it is added;
 * `clearable-fields.test.ts` pins the two key sets equal. See
 * docs/NOTIFICATIONS.md §"Changing one category must not answer for the rest".
 */
const notificationPrefsPatchShape = Object.fromEntries(
  Object.entries(NotificationPrefs.shape).map(([key, field]) => [
    key,
    field.unwrap().optional(),
  ]),
) as {
  // The value type is READ OFF each field, so a future non-boolean pref with a
  // default keeps the static type honest; the runtime always was general.
  [K in keyof typeof NotificationPrefs.shape]: z.ZodOptional<
    ReturnType<(typeof NotificationPrefs.shape)[K]["unwrap"]>
  >;
};

export const UpdateNotificationPrefsRequest = z.object(
  notificationPrefsPatchShape,
);
export type UpdateNotificationPrefsRequest = z.infer<
  typeof UpdateNotificationPrefsRequest
>;

/**
 * Parse stored prefs, honouring the `messages` → `circleMessages` split: a blob
 * written before the split carries one answer for both, and an explicit `false`
 * there must keep circle messages silent rather than resurrect them at the
 * schema default. The only correct way to read stored prefs.
 */
export function resolveNotificationPrefs(raw: unknown): NotificationPrefs {
  const parsed = NotificationPrefs.parse(raw ?? {});
  const blob = (raw ?? {}) as Record<string, unknown>;
  if (blob.circleMessages === undefined && blob.messages === false) {
    return { ...parsed, circleMessages: false };
  }
  return parsed;
}

/** A wall-clock "HH:mm" in 24h form — the canonical value `TimeField` binds, so
 *  the picker and the wire agree without a conversion step. */
const WallClock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

/**
 * A nightly window where nothing is allowed to buzz. A SEPARATE record and
 * endpoint from {@link NotificationPrefs} because it cuts ACROSS every category
 * rather than being one — see docs/NOTIFICATIONS.md §"Quiet hours".
 *
 * `from` may be later than `to`: the window WRAPS past midnight, which is the
 * normal case (22:00 → 07:00). Equal ends are an EMPTY window, not an all-day
 * one — silencing everything forever is what the device switch is for.
 */
export const NotificationQuietHours = z.object({
  enabled: z.boolean().default(false),
  /** Local wall clock the quiet window opens (inclusive). */
  from: WallClock.default("22:00"),
  /** Local wall clock it closes (exclusive). */
  to: WallClock.default("07:00"),
});
export type NotificationQuietHours = z.infer<typeof NotificationQuietHours>;

/**
 * Quiet hours plus the zone they are actually judged in: the most recently seen
 * device's IANA zone, never anything the user picked here. READ-ONLY, and
 * surfaced deliberately so the settings screen can say which clock it is using
 * (see docs/NOTIFICATIONS.md §"Quiet hours"). `null` when no device has reported
 * a zone yet, which is also when quiet hours cannot apply at all.
 */
export const NotificationQuietHoursState = NotificationQuietHours.extend({
  zone: z.string().nullable().default(null),
});
export type NotificationQuietHoursState = z.infer<
  typeof NotificationQuietHoursState
>;

/**
 * Categories quiet hours may never silence: `billing` because a pre-charge
 * notice is legally required, `reminders` and `planBlocks` because the user
 * asked for that exact instant themselves (a block nudge takes three deliberate
 * acts — category, per-block switch, chosen lead time).
 *
 * The `planBlocks` exemption is safe ONLY because every row in that queue is
 * individually flagged by construction: no "notify me for all blocks" path
 * exists to turn it into a nightly firehose. Adding one means revisiting this
 * list in the same change. See docs/NOTIFICATIONS.md §"What quiet hours may
 * never hold".
 */
export const QUIET_HOURS_EXEMPT: readonly NotificationCategory[] = [
  "billing",
  "reminders",
  "planBlocks",
];

export function isQuietHoursExempt(category: NotificationCategory): boolean {
  return QUIET_HOURS_EXEMPT.includes(category);
}

/**
 * Categories that may NEVER be repeated into a linked chat account, whatever
 * `NotificationPrefs.chatNudges` says.
 *
 * **Note the polarity is the opposite of {@link QUIET_HOURS_EXEMPT}'s**, which
 * is why this is not called `CHAT_NUDGE_EXEMPT`: membership there means "send it
 * anyway", membership here means "withhold it". Two lists whose names rhymed and
 * whose meanings inverted would be read wrong exactly once, in the direction
 * that sends a notice somewhere it was never allowed to go.
 *
 * `billing` is here because it is the one category with NO key in
 * {@link NotificationPrefs} — a pre-charge notice is legally required, so it is
 * deliberately unsuppressible. That is a defensible bargain on channels a person
 * chose: they installed the app, they gave an email. It is not one on a channel
 * whose only opt-out is disconnecting an account they linked to run a command,
 * and it would put a subscription-charge DM in somebody's chat client at any
 * hour, since `billing` is quiet-hours exempt too. Nothing is lost by
 * withholding it: the notice still reaches email, the inbox and every registered
 * device, which is the whole of what "required" ever demanded.
 *
 * A category with no switch must not reach a channel with no opt-out. Adding a
 * category to {@link QUIET_HOURS_EXEMPT}, or landing one with no
 * `NotificationPrefs` key, means revisiting this list in the same change.
 */
export const CHAT_NUDGE_EXCLUDED: readonly NotificationCategory[] = ["billing"];

export function isChatNudgeExcluded(category: NotificationCategory): boolean {
  return CHAT_NUDGE_EXCLUDED.includes(category);
}

/** Minutes since local midnight for an "HH:mm", or null when unparseable. */
export function minutesOfDay(hhmm: string): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/**
 * Whether `localMinutes` (minutes since the USER'S local midnight) falls inside
 * the quiet window. Callers own timezone resolution and pass the already
 * localized clock, so this stays pure.
 *
 * A disabled, empty or unparseable window is never quiet — it fails OPEN,
 * because silently swallowing someone's notifications is a far worse failure
 * than one arriving during their evening.
 */
export function isWithinQuietHours(
  quiet: NotificationQuietHours,
  localMinutes: number,
): boolean {
  if (!quiet.enabled) return false;
  const from = minutesOfDay(quiet.from);
  const to = minutesOfDay(quiet.to);
  if (from === null || to === null || from === to) return false;
  return from < to
    ? localMinutes >= from && localMinutes < to
    : // Wraps past midnight: quiet is everything at or after `from`, plus
      // everything before `to` on the far side of the night.
      localMinutes >= from || localMinutes < to;
}

/** The web-subscribe flow needs the server's VAPID public key (null = web push
 *  disabled on this server). */
export const VapidKeyResponse = z.object({ publicKey: z.string().nullable() });
export type VapidKeyResponse = z.infer<typeof VapidKeyResponse>;

/** Deep-link payload carried with a push (all values are strings — FCM/APNs/Web
 *  Push only allow string data). Drives tap routing on every client. */
export const PushNotificationData = z.object({
  // NOT alphabetical: this list and {@link NotificationCategory} run in the
  // same relative order (not one-to-one, but nothing crosses over another
  // entry, and `billing` is last in both), so a notice can be checked against
  // the opt-out it obeys. A new value goes in the matching position of both.
  //
  // A receiver must treat this as an OPEN set: it is a closed `z.enum`, so a
  // kind added after a client shipped would fail `PushNotificationData.parse`.
  // Clients route off a plain string bag with a default branch instead, which
  // is the only reason adding a value here is safe.
  kind: z.enum([
    "message",
    "friendRequest",
    "friendAccepted",
    "circleInvite",
    "story",
    "project",
    "planTogether",
    "reminder",
    "planBlock",
    "dayBrief",
    "mediaRelease",
    // A practice that has gone quiet. Obeys the `rhythms` category.
    // TAP TARGET — `/life?tab=you`, where rhythms are listed and edited. It
    // interpolates NO id, deliberately: no per-rhythm route exists on web or
    // native, so there is nothing for one to address. A publisher SHOULD still
    // send the rhythm's id in `entityId` — it costs nothing and it is what lets
    // this tap land properly the day such a route exists — and the routers
    // ignore it meanwhile, exactly as they do for `reminder`.
    "rhythmNudge",
    // Somebody invited you into a tracker comparison, or joined one of yours.
    // TAP TARGET (a written contract: `deepLinkForPush` in `@pendi/app-core`
    // and its hand-mirrored plain-JS twin `deepLinkPath` in the web service
    // worker can disagree with no typecheck to catch it) — open
    // `/social/compare/<entityId>`, falling back to `/social` when no
    // `entityId` travelled. See docs/NOTIFICATIONS.md §"The push payload is an
    // open set".
    "comparison",
    // The same invitation, for a title two people are watching side by side.
    // A SEPARATE kind from `comparison` and not a nicety: that kind's written
    // tap contract resolves `entityId` against `tracker_comparison`, so a media
    // comparison's id sent under it would address the wrong table.
    // **NOTHING PUBLISHES THIS VALUE YET.** `media-comparisons.service.ts` still
    // ships those invitations as `kind: 'comparison'` with the id deliberately
    // WITHHELD — what it had to do before this value existed, and what it will
    // keep doing until it is switched over — so every one of them still lands on
    // the `/social` fallback. The value and its route exist so that publisher
    // CAN be switched, not because it has been.
    // TAP TARGET — `/social/watch/<entityId>` (the route exists on web and
    // native), falling back to `/social` when no `entityId` travelled. Shares
    // the `comparisons` category with `comparison`: it is the same act by the
    // same person, and nobody should have to silence one to quiet the other.
    "mediaComparison",
    "billing",
  ]),
  conversationId: z.string().optional(),
  circleId: z.string().optional(),
  actorId: z.string().optional(),
  storyId: z.string().optional(),
  projectId: z.string().optional(),
  /** The thing a notice is about — a meetup, a hangout, a plan block, a
   *  reminder, a rhythm, a comparison of either sort — so a tap can land on it
   *  rather than on the tab it lives in. `kind` says which it is; a router that
   *  cannot place it (or gets none) falls back to that kind's list surface.
   *
   *  NOT every kind's routers read it yet (a `reminder` ships its id, but both
   *  routers send `reminder` to `/todos` and never look). That is a tap worth
   *  landing one day, NOT dead weight to strip on an audit of the string bag. */
  entityId: z.string().optional(),
  /** Local date (YYYY-MM-DD) a day-scoped notice belongs to. */
  date: z.string().optional(),
  collapseKey: z.string().optional(),
});
export type PushNotificationData = z.infer<typeof PushNotificationData>;

/** A lightweight in-app notification record (audit + future inbox UI). */
export const InAppNotification = z.object({
  id: z.string(),
  type: z.string(),
  title: z.string(),
  body: z.string(),
  data: z.record(z.string(), z.string()).optional(),
  createdAt: z.iso.datetime(),
  readAt: z.iso.datetime().optional(),
});
export type InAppNotification = z.infer<typeof InAppNotification>;
