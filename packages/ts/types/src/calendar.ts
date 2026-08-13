// External calendars: connected sources, imported events, and the busy feed
// Pendi publishes back.

import { z } from "zod";

// ── Calendar interop ────────────────────────────────────────────────────────

/**
 * Where an external calendar's events come from, named for the TRANSPORT and
 * never a vendor: `ics_file` is a one-shot upload, `ics_url` a pollable
 * subscription URL. Future backends (CalDAV, a live API sync) land here as NEW
 * VALUES, so nothing downstream may branch on a brand name.
 */
export const CalendarSourceKind = z.enum(["ics_file", "ics_url"]);
export type CalendarSourceKind = z.infer<typeof CalendarSourceKind>;

/** Kinds that are re-fetchable on a schedule (a poller can refresh them without
 *  the user re-uploading). Key off this, never an inline `kind === 'ics_url'`,
 *  so a future pollable kind is covered automatically. */
export const POLLABLE_CALENDAR_SOURCES: readonly CalendarSourceKind[] = [
  "ics_url",
];
export const isPollableCalendarSource = (
  k: CalendarSourceKind | null | undefined,
): boolean => !!k && POLLABLE_CALENDAR_SOURCES.includes(k);

/** Outcome of the last refresh attempt for a source. */
export const CalendarSyncStatus = z.enum(["ok", "error"]);
export type CalendarSyncStatus = z.infer<typeof CalendarSyncStatus>;

/**
 * One connected external calendar, user-scoped and vendor-neutral. `url` is only
 * meaningful for a pollable kind (an uploaded file has none); everything else is
 * shared by every kind, so a new backend adds a `CalendarSourceKind` value and
 * reuses this exact row.
 */
export const CalendarSource = z.object({
  id: z.string(),
  kind: CalendarSourceKind,
  /** User-given label ("Work", "Family") — never a provider name. */
  name: z.string(),
  enabled: z.boolean(),
  /** Subscription URL; set only for pollable kinds. */
  url: z.string().optional(),
  createdAt: z.iso.datetime(),
  lastSyncedAt: z.iso.datetime().optional(),
  lastSyncStatus: CalendarSyncStatus.optional(),
  lastSyncError: z.string().optional(),
  /** Events currently stored for this source (last successful sync). */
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
 * A normalized event imported from an external calendar, keyed by its source.
 *
 * RECURRENCE IS PRE-EXPANDED BEFORE STORAGE — one row per concrete occurrence,
 * and deliberately NO `rrule` field. `@pendi/engine`'s `occursOn` (src/time.ts)
 * understands only `FREQ=DAILY` and `FREQ=WEEKLY;BYDAY=…` and SILENTLY RETURNS
 * TRUE for anything else, so a stored rule (MONTHLY, INTERVAL, COUNT, UNTIL,
 * EXDATE…) would be mis-expanded into a daily event. The ICS parser owns
 * expansion, which keeps every reader free of RRULE interpretation entirely.
 */
export const ExternalEvent = z.object({
  id: z.string(),
  /** The `CalendarSource` this occurrence was imported from. */
  sourceId: z.string(),
  /**
   * The foreign calendar's UID for this occurrence — the stable upsert key
   * (`(sourceId, uid)` is UNIQUE), so a re-sync updates in place instead of
   * duplicating. Expanded occurrences of one recurring series must carry
   * per-occurrence-distinct uids (e.g. `⟨uid⟩#⟨recurrence-id⟩`).
   */
  uid: z.string(),
  title: z.string(),
  /** ISO local datetime (no zone suffix) — matches the plan block convention. */
  start: z.string(),
  end: z.string(),
  allDay: z.boolean(),
  /** YYYY-MM-DD of `start`, denormalized for a cheap indexed per-day query. */
  date: z.string(),
  location: z.string().optional(),
  description: z.string().optional(),
});
export type ExternalEvent = z.infer<typeof ExternalEvent>;

/** Create a calendar source. `url` is required for a pollable kind and ignored
 *  otherwise; a file-backed kind uploads its payload separately. */
export const CreateCalendarSourceRequest = z.object({
  kind: CalendarSourceKind,
  name: z.string().min(1).max(120),
  url: z.string().optional(),
  enabled: z.boolean().optional(),
  /** The client's IANA zone (`Intl…timeZone`) — the only reliable source of the
   *  user's real timezone on web, where no device row exists. Stored on the
   *  source for the poller. */
  timeZone: z.string().optional(),
});
export type CreateCalendarSourceRequest = z.infer<
  typeof CreateCalendarSourceRequest
>;

/** Patch a source's user-editable fields. */
export const UpdateCalendarSourceRequest = z.object({
  name: z.string().min(1).max(120).optional(),
  url: z.string().optional(),
  enabled: z.boolean().optional(),
});
export type UpdateCalendarSourceRequest = z.infer<
  typeof UpdateCalendarSourceRequest
>;

/** Import raw ICS text into a source (the on-device/local path — no server, no
 *  network). The client reads the file and sends its text. */
export const ImportCalendarFileRequest = z.object({
  /** Target source; omitted creates one from `name`. */
  sourceId: z.string().optional(),
  name: z.string().min(1).max(120).optional(),
  /** Raw iCalendar document text. */
  ics: z.string(),
  /** The client's IANA zone (`Intl…timeZone`), used to resolve the file's
   *  zoned/UTC times into local wall clock. See {@link CalendarSource.timeZone}. */
  timeZone: z.string().optional(),
});
export type ImportCalendarFileRequest = z.infer<
  typeof ImportCalendarFileRequest
>;

/** Result of an import or a manual re-sync — the refreshed source plus what the
 *  parse produced, so the UI can report "42 events" without a second read. */
export const CalendarSyncResult = z.object({
  source: CalendarSource,
  eventCount: z.number().int().nonnegative(),
  status: CalendarSyncStatus,
  error: z.string().optional(),
});
export type CalendarSyncResult = z.infer<typeof CalendarSyncResult>;

/** The full list the settings surface renders. */
export const CalendarSourceList = z.object({
  sources: z.array(CalendarSource),
});
export type CalendarSourceList = z.infer<typeof CalendarSourceList>;

/**
 * The per-user outbound feed token row (`calendar_feed:⟨userId⟩`) — the capability
 * that lets an external calendar subscribe to the user's plan.
 */
export const CalendarFeed = z.object({
  token: z.string(),
  createdAt: z.iso.datetime(),
  rotatedAt: z.iso.datetime().optional(),

  /**
   * The PUBLIC free/busy token. Its PRESENCE is the on-switch — there is no
   * separate `enabled` flag, because two fields can disagree and this one
   * cannot: absent means the route has nothing to resolve, so "off" answers 404
   * by construction. Disabling UNSETs it, so re-enabling mints a genuinely NEW
   * url rather than resurrecting one the user retired.
   *
   * A SECOND AVAILABILITY-SHARING AXIS, deliberately outside `AvailabilityScope`
   * (see availability.ts), which keys on a RELATIONSHIP with another Pendi
   * account — meaningless for a capability url handed to someone who does not
   * have Pendi at all. In-app visibility is keyed to identity; this is keyed to
   * a secret and revoked by rotating it. Anything answering "who can see when
   * I'm free" must consult BOTH.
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
   * Monotonic content revision, bumped by every schedule/override write.
   * Everything that makes a conditional GET possible hangs off it: DTSTAMP,
   * LAST-MODIFIED, SEQUENCE, and the cross-replica cache check. NOT derived from
   * data timestamps, because removing a `DayOverride` deletes the row and a
   * deletion is invisible to any max(timestamp).
   *
   * A CHANGE MARKER, NOT A CHANGE COUNT: the bumps are fired and not awaited, so
   * concurrent increments can collapse and the value can skip. Never infer "how
   * many edits happened" from a delta. ABSENT means 0 (rows minted before the
   * field existed).
   */
  revision: z.number().int().nonnegative().optional(),
  /** When `revision` last advanced. ABSENT falls back to
   *  `rotatedAt ?? createdAt` — NEVER to `now`, which would reintroduce exactly
   *  the per-render instability this field exists to remove, and would do it
   *  silently (every ETag would miss). */
  revisedAt: z.iso.datetime().optional(),
});
export type CalendarFeed = z.infer<typeof CalendarFeed>;

/** The feed token plus the ready-to-paste subscription URL. */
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
 * `publicSalt?: never` is a compile-time barrier, not documentation. The obvious
 * way to build this response is `{ ...feed, url }`, and a spread does NOT trigger
 * TypeScript's excess-property check, so a plain `CalendarFeedResponse` return
 * type would let the salt onto the wire silently. Typing the field as `never`
 * makes the spread fail to compile, forcing the author to name every field that
 * leaves the server — and a leaked salt is exactly what the busy feed exists to
 * prevent (see `publicSalt` above).
 */
export type CalendarFeedResponse = z.infer<typeof CalendarFeedResponse> & {
  publicSalt?: never;
  revision?: never;
  revisedAt?: never;
};
