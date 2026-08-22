// External calendars: connected sources, imported events, and the busy feed
// Pendi publishes back.

import { z } from "zod";

/** The TRANSPORT an external calendar's events arrive over: `ics_file` is a
 *  one-shot upload, `ics_url` a pollable subscription URL. */
export const CalendarSourceKind = z.enum(["ics_file", "ics_url"]);
export type CalendarSourceKind = z.infer<typeof CalendarSourceKind>;

/** Kinds a poller can refresh without the user re-uploading. Key off this, never
 *  an inline `kind === "ics_url"`. */
export const POLLABLE_CALENDAR_SOURCES: readonly CalendarSourceKind[] = [
  "ics_url",
];
export const isPollableCalendarSource = (
  k: CalendarSourceKind | null | undefined,
): boolean => !!k && POLLABLE_CALENDAR_SOURCES.includes(k);

/** Outcome of the last refresh attempt for a source. */
export const CalendarSyncStatus = z.enum(["ok", "error"]);
export type CalendarSyncStatus = z.infer<typeof CalendarSyncStatus>;

/** One connected external calendar. Every field but `url` is shared by every
 *  kind, so a new transport reuses this row unchanged. */
export const CalendarSource = z.object({
  id: z.string(),
  kind: CalendarSourceKind,
  /** The user's own label ("Work", "Family"), never a provider name. */
  name: z.string(),
  enabled: z.boolean(),
  /** Set only for pollable kinds. */
  url: z.string().optional(),
  createdAt: z.iso.datetime(),
  lastSyncedAt: z.iso.datetime().optional(),
  lastSyncStatus: CalendarSyncStatus.optional(),
  lastSyncError: z.string().optional(),
  /** As of the last SUCCESSFUL sync. */
  eventCount: z.number().int().nonnegative().optional(),
  /**
   * IANA zone the client was in when it connected this source, so the
   * SERVER-SIDE poller (which has no client request, and cannot trust a profile
   * whose location may never have been geocoded) re-expands zoned/UTC ICS times
   * into the same local wall clock the user first saw. ABSENT → the ingest falls
   * back to the profile/device zone, then the host zone.
   */
  timeZone: z.string().optional(),
});
export type CalendarSource = z.infer<typeof CalendarSource>;

/**
 * A normalized event imported from an external calendar.
 *
 * RECURRENCE IS PRE-EXPANDED BEFORE STORAGE — one row per concrete occurrence,
 * and deliberately NO `rrule` field. `@pendi/engine`'s `occursOn` understands
 * only `FREQ=DAILY` and `FREQ=WEEKLY;BYDAY=…` and SILENTLY RETURNS TRUE for
 * anything else, so a stored MONTHLY/INTERVAL/COUNT/UNTIL rule would expand into
 * a daily event. The ICS parser owns expansion, and no reader interprets RRULE.
 */
export const ExternalEvent = z.object({
  id: z.string(),
  sourceId: z.string(),
  /**
   * The foreign calendar's UID for this occurrence, and the upsert key
   * (`(sourceId, uid)` is UNIQUE) so a re-sync updates in place. Expanded
   * occurrences of one series must therefore carry DISTINCT uids, e.g.
   * `⟨uid⟩#⟨recurrence-id⟩`.
   */
  uid: z.string(),
  title: z.string(),
  /** ISO local datetime, NO zone suffix — the plan-block convention. */
  start: z.string(),
  end: z.string(),
  allDay: z.boolean(),
  /** `YYYY-MM-DD` of `start`, denormalized for an indexed per-day query. */
  date: z.string(),
  location: z.string().optional(),
  description: z.string().optional(),
});
export type ExternalEvent = z.infer<typeof ExternalEvent>;

/** `url` is required for a pollable kind and ignored otherwise; a file-backed
 *  kind uploads its payload separately. */
export const CreateCalendarSourceRequest = z.object({
  kind: CalendarSourceKind,
  name: z.string().min(1).max(120),
  url: z.string().optional(),
  enabled: z.boolean().optional(),
  /** The client's IANA zone — the only reliable source of the user's real
   *  timezone on web, where no device row exists. */
  timeZone: z.string().optional(),
});
export type CreateCalendarSourceRequest = z.infer<
  typeof CreateCalendarSourceRequest
>;

export const UpdateCalendarSourceRequest = z.object({
  name: z.string().min(1).max(120).optional(),
  url: z.string().optional(),
  enabled: z.boolean().optional(),
});
export type UpdateCalendarSourceRequest = z.infer<
  typeof UpdateCalendarSourceRequest
>;

/** The client reads the file itself and sends its text, so this path needs no
 *  network. */
export const ImportCalendarFileRequest = z.object({
  /** Absent creates a source from `name`. */
  sourceId: z.string().optional(),
  name: z.string().min(1).max(120).optional(),
  /** Raw iCalendar document text. */
  ics: z.string(),
  /** Resolves the file's zoned/UTC times into local wall clock — see
   *  {@link CalendarSource}.`timeZone`. */
  timeZone: z.string().optional(),
});
export type ImportCalendarFileRequest = z.infer<
  typeof ImportCalendarFileRequest
>;

/** The refreshed source plus what the parse produced, so a caller can report
 *  the count without a second read. */
export const CalendarSyncResult = z.object({
  source: CalendarSource,
  eventCount: z.number().int().nonnegative(),
  status: CalendarSyncStatus,
  error: z.string().optional(),
});
export type CalendarSyncResult = z.infer<typeof CalendarSyncResult>;

export const CalendarSourceList = z.object({
  sources: z.array(CalendarSource),
});
export type CalendarSourceList = z.infer<typeof CalendarSourceList>;

/** The per-user outbound feed row (`calendar_feed:⟨userId⟩`) — the capability
 *  that lets an external calendar subscribe to the user's plan. */
export const CalendarFeed = z.object({
  token: z.string(),
  createdAt: z.iso.datetime(),
  rotatedAt: z.iso.datetime().optional(),

  /**
   * The PUBLIC free/busy token. Its PRESENCE is the on-switch — no separate
   * `enabled` flag, because two fields can disagree and this one cannot: absent
   * means the route has nothing to resolve. Disabling UNSETs it, so re-enabling
   * mints a genuinely new url rather than resurrecting a retired one.
   *
   * A SECOND availability-sharing axis, outside `AvailabilityScope`
   * (availability.ts), which keys on a relationship with another Pendi account
   * and so cannot describe a url handed to someone without Pendi at all.
   * Anything answering "who can see when I'm free" must consult BOTH.
   */
  publicToken: z.string().optional(),
  publicCreatedAt: z.iso.datetime().optional(),
  publicRotatedAt: z.iso.datetime().optional(),
  /**
   * Secret that makes the public feed's UIDs opaque. SERVER-ONLY — it must never
   * reach {@link CalendarFeedResponse}.
   *
   * A Pendi block uid is `goal-<label-slug>` / `commit-<label-slug>`, so
   * publishing it verbatim would put goal and commitment names in the one
   * document whose entire purpose is to reveal only WHEN. Salting with a STORED
   * secret rather than with `publicToken` also stops whoever holds the url from
   * confirming a guessed label by recomputing the hash.
   */
  publicSalt: z.string().optional(),

  /**
   * Content revision, bumped by every schedule/override write. DTSTAMP,
   * LAST-MODIFIED, SEQUENCE and the cross-replica cache check all hang off it.
   * NOT derived from data timestamps, because removing a `DayOverride` deletes
   * the row and a deletion is invisible to any max(timestamp).
   *
   * A CHANGE MARKER, NOT A CHANGE COUNT: the bumps are fired and not awaited, so
   * concurrent increments can collapse and the value can skip. ABSENT means 0.
   */
  revision: z.number().int().nonnegative().optional(),
  /** When `revision` last advanced. ABSENT falls back to
   *  `rotatedAt ?? createdAt` — NEVER to `now`, which would reintroduce exactly
   *  the per-render instability this field exists to remove, and would do it
   *  silently (every ETag would miss). */
  revisedAt: z.iso.datetime().optional(),
});
export type CalendarFeed = z.infer<typeof CalendarFeed>;

export const CalendarFeedResponse = z.object({
  token: z.string(),
  url: z.string(),
  createdAt: z.iso.datetime(),
  rotatedAt: z.iso.datetime().optional(),
  /** Present ⇔ the busy-only link is switched on. */
  publicToken: z.string().optional(),
  publicUrl: z.string().optional(),
  publicRotatedAt: z.iso.datetime().optional(),
});

/**
 * The wire shape, with the row's secrets made UNREPRESENTABLE.
 *
 * `?: never` is a compile-time barrier, not documentation. The obvious way to
 * build this response is `{ ...feed, url }`, and a spread does NOT trigger
 * TypeScript's excess-property check — so without these the salt reaches the
 * wire silently. Typing them `never` makes the spread fail to compile, forcing
 * the author to name every field that leaves the server.
 */
export type CalendarFeedResponse = z.infer<typeof CalendarFeedResponse> & {
  publicSalt?: never;
  revision?: never;
  revisedAt?: never;
};
