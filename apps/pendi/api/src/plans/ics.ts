import { createHash } from 'node:crypto';
import ICAL from 'ical.js';
import { EXTERNAL_EVENT_UID_PREFIX, isExternalEventUid } from '@pendi/engine';
import type {
  ScheduleVersion,
  DayOverride,
  RecurringBlock,
} from '@pendi/types';

/**
 * iCalendar (RFC 5545) at the edge, via `ical.js`, rendered from the typed
 * schedule/overrides and never the canonical store — docs/SCHEDULING.md
 * § "Outbound calendar feeds".
 *
 * TIMES ARE DELIBERATELY FLOATING (no TZID, no VTIMEZONE). A Pendi day is a
 * shape — "focus at 09:00" — not an instant, and RFC 5545 floating local time is
 * exactly that semantic. Do not "fix" this by attaching a timezone.
 */

const PRODID = '-//Pendi//Day Plan//EN';

/** Blocks seeded from an IMPORTED external calendar carry this uid prefix and
 *  are filtered out of everything Pendi publishes, so a plan that subscribes to a
 *  calendar which subscribes back cannot echo events into a loop. The inbound
 *  importer owns the other half of the contract: it stamps the prefix. */
export const EXTERNAL_BLOCK_UID_PREFIX = EXTERNAL_EVENT_UID_PREFIX;

/** Tolerates `undefined` because an override row's uid is optional at this
 *  boundary; otherwise `@pendi/engine`'s predicate, not a second copy of it. */
export const isExternalBlockUid = (uid: string | undefined): boolean =>
  !!uid && isExternalEventUid(uid);

const uidOf = (blockUid: string) => `${blockUid}@pendi.io`;
const localTime = (iso: string) =>
  ICAL.Time.fromString(iso.replace(/Z$/, '').slice(0, 19), undefined);
const atLocal = (date: string, hhmm: string) =>
  ICAL.Time.fromString(`${date}T${hhmm}:00`, undefined);

/** DTSTAMP is REQUIRED on every VEVENT (RFC 5545 §3.6.1) and must be UTC. One
 *  stamp per render, which is also what makes a re-fetch diff cleanly. */
const nowStamp = () => ICAL.Time.fromJSDate(new Date(), true);

/** Advisory re-poll cadence. Emitted as BOTH the standard property and the X-
 *  variant — client coverage is split between them. */
const REFRESH_INTERVAL = 'PT1H';

/** How much a rendered document is allowed to say. `busy` is the PUBLIC feed's
 *  only mode: same times, same recurrence, no titles, notes or categories. */
export type IcsDetail = 'full' | 'busy';

/**
 * The document's revision, from `calendar_feed`. Without one, DTSTAMP is
 * `new Date()` per render, so no two responses are byte-identical and no
 * conditional GET can ever succeed.
 */
export interface IcsRevision {
  /** UTC instant the published calendar last changed; drives DTSTAMP and
   *  LAST-MODIFIED (RFC 5545 §3.8.7.2). */
  at: string;
  /** Monotonic counter. Clamped to RFC 5545's INTEGER range by the renderer. */
  sequence: number;
}

/**
 * Derive the revision to render a feed at. **Always build an {@link IcsRevision}
 * with this — never straight from `calendar_feed.revision`**, which only moves on
 * a write: see docs/SCHEDULING.md § "Outbound calendar feeds" for why a date
 * boundary changes the document with no write at all, and why a SEQUENCE that did
 * not move there lets clients dedupe the update away (RFC 5546 §2.1.4).
 *
 * The cost of folding in the render day is that SEQUENCE advances nightly whether
 * or not anything changed, so it no longer distinguishes "your schedule changed"
 * from "it is tomorrow". Acceptable for a feed replaced wholesale on each poll;
 * SEQUENCE carries decisive weight in iTIP (RFC 5546), so do not copy this into
 * anything that emails an invitation.
 *
 * `renderDate` is the LOCAL date being rendered; `at` is the UTC instant of that
 * date's start, which east of UTC LEADS the viewer's wall clock — so anything
 * emitting an HTTP `Last-Modified` from it must clamp to now.
 *
 * @throws if `renderDate` is not `YYYY-MM-DD`. Falling back silently would drop
 * `sequence` by the whole day term (~20,000) and hand back a raw, possibly
 * non-ISO `at` for a REQUIRED property.
 */
export function icsRevisionFor(
  feed: { revision: number; revisedAt: string },
  renderDate: string,
): IcsRevision {
  const dayStartMs = /^\d{4}-\d{2}-\d{2}$/.test(renderDate)
    ? Date.parse(`${renderDate}T00:00:00Z`)
    : Number.NaN;
  if (!Number.isFinite(dayStartMs)) {
    throw new Error(
      `icsRevisionFor: renderDate must be YYYY-MM-DD, got "${renderDate}"`,
    );
  }
  // A corrupt `revisedAt` collapses to the epoch, which loses nothing: any
  // modern render day already dominates it.
  const revisedMs = Date.parse(feed.revisedAt);
  const at = new Date(
    Math.max(dayStartMs, Number.isFinite(revisedMs) ? revisedMs : 0),
  ).toISOString();
  return {
    at,
    sequence:
      Math.max(0, feed.revision) +
      Math.max(0, Math.floor(dayStartMs / 86_400_000)),
  };
}

/**
 * A discriminated union rather than a flag bag so the compiler enforces the salt
 * in busy mode: there must be no path on which the redactor falls back to
 * publishing raw block uids, which encode user labels.
 */
export type ScheduleIcsOptions =
  | { detail?: 'full'; calName?: string; revision?: IcsRevision }
  | {
      detail: 'busy';
      /** Per-feed secret that makes published uids opaque. */
      uidSalt: string;
      calName?: string;
      revision?: IcsRevision;
    };

const BUSY_CAL_NAME = 'Pendi — Busy';

/**
 * The ONLY properties a busy VEVENT may inherit from the full render. SUMMARY and
 * TRANSP are absent because {@link redactToBusy} writes them itself, after this
 * list has done its work.
 *
 * An ALLOW-LIST, applied as one post-pass over the FINISHED document rather than
 * `if (!busy)` guards in the builders. A property somebody adds to the full
 * renderer tomorrow — LOCATION, ATTENDEE, a URL back into the app — is absent
 * from this set and is therefore dropped without anyone remembering it exists: it
 * fails CLOSED, where a deny-list ships the new property to a world-readable URL
 * and nothing complains. `ics.spec.ts` keeps its own copy of this list and asserts
 * a real render is a subset of it, so widening this set breaks the build until a
 * human agrees.
 *
 * NOTE THE ABSENCE OF `STATUS`. Free/busy keys off TRANSP (RFC 5545 §3.8.2.7).
 * CONFIRMED would assert a commitment a Pendi block does not have, and TENTATIVE
 * invites clients to render the block as not-really-busy.
 */
const BUSY_ALLOWED_PROPERTIES: ReadonlySet<string> = new Set([
  'uid',
  'dtstamp',
  'dtstart',
  'dtend',
  'duration',
  'rrule',
  'rdate',
  'exdate',
  'recurrence-id',
  'sequence',
  'last-modified',
]);

/** RFC 5545 §3.8.7.4 types SEQUENCE as INTEGER, i.e. a signed 32-bit maximum. */
const MAX_SEQUENCE = 2_147_483_647;

const clampSequence = (n: number): number =>
  Number.isFinite(n) ? Math.min(Math.max(0, Math.floor(n)), MAX_SEQUENCE) : 0;

/**
 * An opaque, per-feed-stable UID for a published busy event.
 *
 * Block uids encode user labels — `schedule.ts` builds `goal-<slug>` — so a
 * public feed publishing them raw would say `UID:goal-therapy-tuesdays@pendi.io`
 * to anyone holding the URL and defeat the entire feature. Hashing under the
 * feed's own secret salt keeps the uid stable for the subscriber (so clients
 * update rather than duplicate) while making it useless to anyone else, and
 * uncorrelatable BETWEEN feeds. The NUL separator keeps the salt/uid boundary
 * unambiguous, so no (salt, uid) pair can collide with a different one.
 *
 * Takes the UID **as rendered**, so a master and its RECURRENCE-ID override hash
 * to the same opaque uid and stay linked as one series.
 */
const busyUid = (uidSalt: string, renderedUid: string): string =>
  `busy-${createHash('sha256')
    .update(uidSalt, 'utf8')
    .update('\0', 'utf8')
    .update(renderedUid, 'utf8')
    .digest('hex')
    .slice(0, 32)}@pendi.io`;

/** Reduce one finished VEVENT to "this person is busy": nothing but times and
 *  recurrence survive. Applied to the assembled component, so masters,
 *  RECURRENCE-ID overrides and one-off adds all go through the same pass and no
 *  shape of event can miss it. */
function redactToBusy(
  ve: InstanceType<typeof ICAL.Component>,
  uidSalt: string,
): void {
  const renderedUid = String(ve.getFirstPropertyValue('uid') ?? '');
  // Snapshot the names BEFORE removing anything. `getAllProperties()` hands back
  // a view over the underlying jCal array, so removing while iterating it skips
  // entries — which here means a property surviving into a public feed.
  const present = new Set(ve.getAllProperties().map((p) => p.name));
  for (const name of present) {
    if (!BUSY_ALLOWED_PROPERTIES.has(name)) ve.removeAllProperties(name);
  }
  ve.updatePropertyWithValue('uid', busyUid(uidSalt, renderedUid));
  ve.updatePropertyWithValue('summary', 'Busy');
  ve.updatePropertyWithValue('transp', 'OPAQUE');
}

/** The UTC stamp a render is pinned to. A malformed `at` degrades to the render
 *  clock rather than emitting an invalid DTSTAMP: the property is REQUIRED, so
 *  junk there is worse than an unstable body. */
const stampFor = (
  revision: IcsRevision | undefined,
): InstanceType<typeof ICAL.Time> => {
  if (!revision) return nowStamp();
  const ms = Date.parse(revision.at);
  return Number.isFinite(ms)
    ? ICAL.Time.fromJSDate(new Date(ms), true)
    : nowStamp();
};

/**
 * Pin a VEVENT to the document's revision. LAST-MODIFIED is the same instant as
 * DTSTAMP by construction — absent a METHOD, RFC 5545 §3.8.7.2 defines DTSTAMP as
 * when the information was last revised, so for a published calendar the two ARE
 * the same fact.
 */
function stampRevision(
  ve: InstanceType<typeof ICAL.Component>,
  revision: IcsRevision,
  stamp: InstanceType<typeof ICAL.Time>,
): void {
  ve.updatePropertyWithValue('last-modified', stamp);
  ve.updatePropertyWithValue('sequence', clampSequence(revision.sequence));
}

function newCalendar(
  name: string,
  opts: { refresh?: boolean } = {},
): InstanceType<typeof ICAL.Component> {
  const cal = new ICAL.Component(['vcalendar', [], []]);
  cal.updatePropertyWithValue('prodid', PRODID);
  cal.updatePropertyWithValue('version', '2.0');
  cal.updatePropertyWithValue('calscale', 'GREGORIAN');
  cal.updatePropertyWithValue('x-wr-calname', name);
  if (opts.refresh) {
    const refresh = new ICAL.Property('refresh-interval', cal);
    refresh.setParameter('value', 'DURATION');
    refresh.setValue(REFRESH_INTERVAL);
    cal.addProperty(refresh);
    cal.updatePropertyWithValue('x-published-ttl', REFRESH_INTERVAL);
  }
  return cal;
}

/**
 * The first instance of `recur` on or after `anchor`.
 *
 * RFC 5545 §3.8.5.3 makes DTSTART itself an occurrence of the recurrence set,
 * whatever BYDAY says. So anchoring every block on `schedule.validFrom` publishes
 * a phantom occurrence whenever that day is not one the rule admits — save your
 * profile on a Sunday with a Mon–Fri commitment and every subscriber renders a
 * Sunday instance, which no EXDATE can suppress because Pendi never generates it.
 *
 * `ical.js`'s own iterator is the authority for "does this rule admit this date".
 * `@pendi/engine`'s `occursOn` is emphatically NOT usable here: it answers "every
 * day" for any rule beyond FREQ=DAILY / FREQ=WEEKLY;BYDAY.
 */
function firstOccurrence(
  recur: InstanceType<typeof ICAL.Recur>,
  anchor: InstanceType<typeof ICAL.Time>,
): InstanceType<typeof ICAL.Time> {
  try {
    // An exhausted or unparseable rule yields null; publishing the raw anchor
    // then beats dropping the block out of the feed.
    return recur.iterator(anchor).next() ?? anchor;
  } catch {
    return anchor;
  }
}

function masterEvent(
  block: RecurringBlock,
  anchorDate: string,
  stamp: InstanceType<typeof ICAL.Time>,
) {
  const recur = ICAL.Recur.fromString(block.rrule);
  const ve = new ICAL.Component('vevent');
  ve.updatePropertyWithValue('uid', uidOf(block.uid));
  ve.updatePropertyWithValue('dtstamp', stamp);
  ve.updatePropertyWithValue(
    'dtstart',
    firstOccurrence(recur, atLocal(anchorDate, block.startLocal)),
  );
  ve.updatePropertyWithValue('duration', `PT${block.durationMin}M`);
  ve.updatePropertyWithValue('summary', block.title);
  if (block.recommendation)
    ve.updatePropertyWithValue('description', block.recommendation);
  ve.updatePropertyWithValue('rrule', recur);
  ve.updatePropertyWithValue('categories', block.kind);
  return ve;
}

/**
 * The user's standing schedule as a subscribable recurring calendar: one master
 * VEVENT per block, with each override applied as an EXDATE (skip), a
 * RECURRENCE-ID override (modify), or a standalone event (add). See
 * docs/SCHEDULING.md § "Outbound calendar feeds".
 *
 * ONE renderer, two detail levels — never a `scheduleToBusyICS` twin. The
 * recurrence machinery below is hard-won, and for the public feed the drift mode
 * of a parallel copy is a privacy leak, so `busy` is a post-pass over exactly the
 * same document rather than a second path through the same problem.
 *
 * Imported external blocks are excluded ({@link EXTERNAL_BLOCK_UID_PREFIX}), IN
 * BUSY MODE TOO: republishing a third party's meeting times to a world-readable
 * URL is a disclosure Pendi has no consent for, and dropping the filter would
 * reopen the echo loop. The honest consequence is that the public feed
 * UNDER-REPORTS how busy the user is, and the settings copy has to say so.
 */
export function scheduleToICS(
  schedule: ScheduleVersion,
  overrides: DayOverride[] = [],
  opts: ScheduleIcsOptions = {},
): string {
  const busy = opts.detail === 'busy' ? opts : null;
  const cal = newCalendar(opts.calName ?? (busy ? BUSY_CAL_NAME : 'Pendi'), {
    refresh: true,
  });
  const stamp = stampFor(opts.revision);
  const blocks = schedule.blocks.filter((b) => !isExternalBlockUid(b.uid));
  const byUid = new Map(blocks.map((b) => [b.uid, b]));
  const masters = new Map<string, InstanceType<typeof ICAL.Component>>();

  for (const block of blocks) {
    const ve = masterEvent(block, schedule.validFrom, stamp);
    masters.set(block.uid, ve);
    cal.addSubcomponent(ve);
  }

  for (const o of overrides) {
    // An override that targets (or adds) an imported event never publishes — its
    // master is not in `byUid` either, so `modify`/`exclude` already fall
    // through; `add` needs the explicit guard.
    if (isExternalBlockUid(o.uid)) continue;
    const block = byUid.get(o.uid);
    if (o.op === 'exclude' && block) {
      masters
        .get(o.uid)
        ?.addPropertyWithValue('exdate', atLocal(o.date, block.startLocal));
    } else if (o.op === 'modify' && block) {
      const ov = new ICAL.Component('vevent');
      ov.updatePropertyWithValue('uid', uidOf(block.uid));
      ov.updatePropertyWithValue('dtstamp', stamp);
      ov.updatePropertyWithValue(
        'recurrence-id',
        atLocal(o.date, block.startLocal),
      );
      ov.updatePropertyWithValue(
        'dtstart',
        atLocal(o.date, o.patch?.startLocal ?? block.startLocal),
      );
      ov.updatePropertyWithValue(
        'duration',
        `PT${o.patch?.durationMin ?? block.durationMin}M`,
      );
      ov.updatePropertyWithValue('summary', o.patch?.title ?? block.title);
      const desc = o.patch?.recommendation ?? block.recommendation;
      if (desc) ov.updatePropertyWithValue('description', desc);
      // A RECURRENCE-ID override REPLACES its instance wholesale, so it has to
      // re-state everything the master carried.
      ov.updatePropertyWithValue('categories', o.patch?.kind ?? block.kind);
      cal.addSubcomponent(ov);
    } else if (o.op === 'add') {
      const ev = new ICAL.Component('vevent');
      ev.updatePropertyWithValue('uid', `${o.uid}-${o.date}@pendi.io`);
      ev.updatePropertyWithValue('dtstamp', stamp);
      ev.updatePropertyWithValue(
        'dtstart',
        atLocal(o.date, o.patch?.startLocal ?? '12:00'),
      );
      ev.updatePropertyWithValue(
        'duration',
        `PT${o.patch?.durationMin ?? 45}M`,
      );
      ev.updatePropertyWithValue('summary', o.patch?.title ?? 'Personal time');
      if (o.patch?.recommendation)
        ev.updatePropertyWithValue('description', o.patch.recommendation);
      if (o.patch?.kind) ev.updatePropertyWithValue('categories', o.patch.kind);
      cal.addSubcomponent(ev);
    }
  }

  // Both steps run over the finished document, after every builder above has had
  // its say, so neither can be forgotten by whoever adds the next kind of event.
  for (const ve of cal.getAllSubcomponents('vevent')) {
    if (opts.revision) stampRevision(ve, opts.revision, stamp);
    if (busy) redactToBusy(ve, busy.uidSalt);
  }

  return cal.toString();
}
