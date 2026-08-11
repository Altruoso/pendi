// Push notifications across a person's devices: registration, categories,
// quiet hours, and the payload a notice carries.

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
    /** The device's IANA zone (`Intl…resolvedOptions().timeZone`). The one
     *  reliable way to know a user's wall clock: the profile location's
     *  `timezone` is only populated on the Open-Meteo geocoding path, so on a
     *  Google-Places deployment it is absent for nearly everyone. Time-of-day
     *  sensitive sends (release roll-ups) resolve the user's clock from here. */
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

/** What a user can be notified about (per-category opt-out, default on). */
export const NotificationCategory = z.enum([
  // Direct messages. Circle messages are a SEPARATE key: a busy circle is the
  // noisiest thing the app can send, and silencing it must never cost the user
  // their DMs.
  "messages",
  "circleMessages",
  "friendRequests",
  "circleInvites",
  "stories",
  // Shared projects: an invite, a handoff answered, a step finished by someone
  // else. Previously laundered through `messages`, which meant turning off DMs
  // silently killed project handoffs.
  "projects",
  // Plans made with other people: a meetup proposed or answered, a circle
  // hangout, an RSVP landing with the organizer.
  "planTogether",
  // The user's own reminders, delivered at the instant they chose. Their words,
  // their time: the least surprising notification the app can send.
  "reminders",
  // A block on today's plan is about to start. Opt-IN as a category, and opt-in
  // AGAIN per block, so nothing nags by default (see `notifyAtStart` on an
  // event override).
  "planBlocks",
  // One morning note when the day is shaped. Opt-IN: a daily self-invited
  // summary is welcome, a daily uninvited one is a summons.
  "dayBrief",
  // New-release roll-ups for media the user explicitly tracks. Unlike a person
  // reaching out, this is a content broadcast — so it is opt-IN, invited in
  // context from the Playlist.
  "mediaReleases",
  // Somebody invited you to watch a metric side by side, or answered your
  // invitation. A person reaching out about a thing you both do — the same
  // shape as a friend request, and kept out of `friendRequests` so silencing
  // one never silences the other.
  "comparisons",
  // Billing/pre-charge notices. Intentionally NOT a key in NotificationPrefs —
  // a subscription charge reminder is legally required, so it is never
  // user-suppressible (the sender treats a missing pref key as "always on").
  "billing",
]);
export type NotificationCategory = z.infer<typeof NotificationCategory>;

/**
 * Per-category opt-outs. A key missing from the stored blob falls back to the
 * default below, so every default is a decision about people who never opened
 * this screen: ON only where another PERSON is acting toward the user (or the
 * user set the cue themselves), OFF for anything the product initiates.
 *
 * `circleMessages` is the one key that must not be read naively: it was split
 * out of `messages` after launch, so a stored blob with `messages: false` and
 * no `circleMessages` means the user silenced BOTH. Read prefs through
 * {@link resolveNotificationPrefs}, never `NotificationPrefs.parse` directly.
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
  /** Opt-IN: a content broadcast, not a person reaching out, so existing users
   *  are never retroactively enrolled by a schema default. */
  mediaReleases: z.boolean().default(false),
  /** ON, for the same reason as `friendRequests`: another PERSON is inviting
   *  you into something, and an invitation nobody hears is an invitation that
   *  did not happen. */
  comparisons: z.boolean().default(true),
});
export type NotificationPrefs = z.infer<typeof NotificationPrefs>;

/**
 * Change some categories and leave the rest alone — **the shape that makes
 * "absent" actually absent.**
 *
 * `NotificationPrefs.partial()` does not do this, and the difference is not
 * academic. `.partial()` marks a key optional; it does NOT stop the
 * `.default()` underneath from firing, so
 * `NotificationPrefs.partial().parse({ messages: false })` comes back with all
 * TWELVE keys at their defaults. `NotificationsService.setPrefs` layers what it
 * is handed over what is stored, so a caller who names one category resets
 * every other one: the three opt-INs (`dayBrief`, `planBlocks`,
 * `mediaReleases`) forced off, and anything the user silenced resurrected to
 * `true` — which `resolveNotificationPrefs` cannot repair afterwards, because a
 * written `true` is an explicit answer rather than an absence.
 *
 * Derived from `NotificationPrefs.shape` rather than restated, so a new
 * category is a value and not a second edit: add it above and it is patchable
 * here the same day. `unwrap()` peels the `.default()` off each field, leaving
 * the field's own schema; `clearable-fields.test.ts` pins the two key sets
 * equal so the derivation cannot silently stop covering one.
 */
const notificationPrefsPatchShape = Object.fromEntries(
  Object.entries(NotificationPrefs.shape).map(([key, field]) => [
    key,
    field.unwrap().optional(),
  ]),
) as {
  // The value type is READ OFF each field rather than written down, so the day
  // a non-boolean pref with a default is added the static type follows it. The
  // runtime was always general — `unwrap()` peels whatever default is there —
  // and a hard-coded `ZodBoolean` here would have been the half that lied.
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
 * schema default.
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
 * A nightly window where nothing is allowed to buzz. Deliberately a SEPARATE
 * record and endpoint from {@link NotificationPrefs}: that shape is a map of
 * category → boolean, and quiet hours is a time window that cuts ACROSS every
 * category. Folding it in would mean a key that isn't a category, which is the
 * kind of shape drift that costs every future reader a second look.
 *
 * `from` may be later than `to` — the window wraps past midnight, which is the
 * normal case (22:00 → 07:00). A window whose ends are equal is empty, not
 * all-day: silencing everything forever is what the device switch is for.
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
 * Quiet hours plus the zone they are actually judged in, which is the most
 * recently seen device's IANA zone rather than anything the user picked here.
 *
 * Read-only, and surfaced deliberately: someone whose phone is in Kolkata but
 * who last opened Pendi on a London laptop is held mid-afternoon and rung at
 * half three, and the only defensible version of that is one the settings
 * screen names out loud. `null` when no device has reported a zone yet, which
 * is also when quiet hours cannot apply at all.
 */
export const NotificationQuietHoursState = NotificationQuietHours.extend({
  zone: z.string().nullable().default(null),
});
export type NotificationQuietHoursState = z.infer<
  typeof NotificationQuietHoursState
>;

/**
 * Categories quiet hours may never silence.
 *
 * `billing` because a pre-charge notice is legally required, and `reminders`
 * because the user wrote it and picked its instant — holding back a 3am alarm
 * someone deliberately set is the app overruling them about their own night.
 *
 * `planBlocks` for the same reason, only more so: a block nudge takes THREE
 * deliberate acts — the category on, the per-block switch, and an explicitly
 * chosen lead time — which is strictly more consent than a reminder. Someone
 * who flags an 05:00 departure asked for that nudge three times, and this is
 * why the sender drops its own sleep-window filter rather than second-guessing
 * them. The exemption is safe here specifically because every row in that queue
 * is individually flagged by construction: there is no "notify me for all
 * blocks" path that could turn it into a nightly firehose.
 *
 * Everything else is Pendi or another person choosing the moment, which is
 * exactly what a quiet window exists to defer.
 */
export const QUIET_HOURS_EXEMPT: readonly NotificationCategory[] = [
  "billing",
  "reminders",
  "planBlocks",
];

export function isQuietHoursExempt(category: NotificationCategory): boolean {
  return QUIET_HOURS_EXEMPT.includes(category);
}

/** Minutes since local midnight for an "HH:mm", or null when unparseable. */
export function minutesOfDay(hhmm: string): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/**
 * Whether `localMinutes` (minutes since the USER'S local midnight) falls inside
 * the quiet window. Callers own the timezone resolution and pass the already
 * localized clock, so this stays pure and testable.
 *
 * Disabled or unparseable windows are never quiet: a malformed stored value
 * must fail OPEN, because silently swallowing someone's notifications is a far
 * worse failure than one that arrives during their evening.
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
  // Not alphabetical: this list and {@link NotificationCategory} run in the
  // same relative order, so the two can be read side by side when checking
  // that a notice deep-links to the thing whose opt-out it obeys. (They are
  // not one-to-one in either direction — `circleMessages` shares the `message`
  // kind, `friendAccepted` shares the `friendRequests` category — but nothing
  // crosses over another entry, and `billing` is last in both.)
  //
  // A receiver must treat this as an OPEN set: it is a closed `z.enum`, so a
  // kind added after a client shipped fails `PushNotificationData.parse`, and
  // the clients accordingly route off a plain string bag with a default branch
  // rather than parsing. Adding a value here is safe precisely because of that;
  // making a receiver parse this schema would end it.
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
    // Somebody invited you into a tracker comparison, or joined one of yours.
    // (A join notifies the current steward, who is not necessarily whoever
    // sent the invitation — stewardship passes.) TAP TARGET — this sentence
    // is the contract two separately-written routers implement,
    // `deepLinkForPush` in `@pendi/app-core` and its hand-mirrored twin
    // `deepLinkPath` in `apps/pendi/web/static/service-worker.js` (plain JS,
    // so no typecheck will ever tell you the two disagree): open
    // `/social/compare/<entityId>`, falling back to `/social` when no
    // `entityId` travelled.
    "comparison",
    "billing",
  ]),
  conversationId: z.string().optional(),
  circleId: z.string().optional(),
  actorId: z.string().optional(),
  storyId: z.string().optional(),
  projectId: z.string().optional(),
  /** The thing a notice is about — a meetup, a hangout, a plan block, a
   *  reminder, or a comparison — so a tap can land on it rather than on the
   *  tab it lives in. `kind` says which of those it is and where it opens; a
   *  router that cannot place it (or gets none) falls back to that kind's list
   *  surface.
   *
   *  NOT every kind's routers read it yet, so "can land" is deliberate: a
   *  `reminder` ships its id here, but both routers send `reminder` to
   *  `/todos` unconditionally and never look. That is a tap worth landing one
   *  day (the reminder's own text is the whole message, so the list is a fair
   *  place to arrive meanwhile) — it is NOT dead weight to strip on an audit
   *  of the string bag, which would foreclose the fix. */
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
