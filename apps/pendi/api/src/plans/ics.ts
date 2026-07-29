import { createHash } from 'node:crypto';
import ICAL from 'ical.js';
import { EXTERNAL_EVENT_UID_PREFIX, isExternalEventUid } from '@pendi/engine';
import type {
  ScheduleVersion,
  DayOverride,
  GeneratedDayPlan,
  RecurringBlock,
} from '@pendi/types';

/**
 * iCalendar (RFC 5545) at the edge — rendered from the typed schedule/overrides,
 * never the canonical store. `scheduleToICS` emits the real recurring calendar
 * (master VEVENTs with RRULE + RECURRENCE-ID/EXDATE overrides) for subscription;
 * `dayToICS` emits a single expanded day. Built with `ical.js`.
 *
 * TIMES ARE DELIBERATELY FLOATING (no TZID, no VTIMEZONE). A Pendi day is a
 * shape — "focus at 09:00" — not an instant, and it follows the viewer wherever
 * they are. RFC 5545 floating local time is exactly that semantic. Do not
 * "fix" this by attaching a timezone.
 */

const PRODID = '-//Pendi//Day Plan//EN';

/**
 * Blocks seeded from an IMPORTED external calendar carry this uid prefix. They
 * are filtered out of everything we publish so a plan that subscribes to a
 * calendar which subscribes back to Pendi cannot echo events into a loop — the
 * feed only ever publishes what Pendi itself owns. The inbound importer owns
 * the other half of this contract (it stamps the prefix).
 */
export const EXTERNAL_BLOCK_UID_PREFIX = EXTERNAL_EVENT_UID_PREFIX;

/**
 * True for anything that came in from someone else's calendar. Tolerates
 * `undefined` because an override row's uid is optional at this boundary;
 * otherwise this is the engine's predicate, not a second copy of it.
 */
export const isExternalBlockUid = (uid: string | undefined): boolean =>
  !!uid && isExternalEventUid(uid);

const uidOf = (blockUid: string) => `${blockUid}@pendi.io`;
const localTime = (iso: string) =>
  ICAL.Time.fromString(iso.replace(/Z$/, '').slice(0, 19), undefined);
const atLocal = (date: string, hhmm: string) =>
  ICAL.Time.fromString(`${date}T${hhmm}:00`, undefined);

/**
 * DTSTAMP is REQUIRED on every VEVENT (RFC 5545 §3.6.1) and must be UTC. One
 * stamp per render, so every event in a document agrees on when it was
 * produced — which is also what makes a re-fetch diff cleanly for subscribers.
 */
const nowStamp = () => ICAL.Time.fromJSDate(new Date(), true);

/** How often a subscribing client should re-poll. Advisory, but both the
 *  standard property and the widely-implemented X- variant are needed for
 *  broad client coverage. */
const REFRESH_INTERVAL = 'PT1H';

/**
 * How much a rendered document is allowed to say about a block.
 *
 * `busy` is the PUBLIC feed's only mode: same times, same recurrence, no titles,
 * no notes, no categories.
 */
export type IcsDetail = 'full' | 'busy';

/**
 * The document's revision, from `calendar_feed`.
 *
 * Without one, DTSTAMP is `new Date()` per render, so no two responses are byte
 * identical and no conditional GET can ever succeed. `at` drives DTSTAMP and
 * LAST-MODIFIED (RFC 5545 §3.8.7.2 defines DTSTAMP as "when the information was
 * last revised" in the absence of METHOD, so this is the literal reading);
 * `sequence` drives SEQUENCE.
 */
export interface IcsRevision {
  /** UTC instant the published calendar last changed. */
  at: string;
  /** Monotonic counter. Clamped to RFC 5545's INTEGER range by the renderer. */
  sequence: number;
}

/**
 * Derive the revision to render a feed at. **Always build an {@link IcsRevision}
 * with this — never straight from `calendar_feed.revision`.**
 *
 * `revision` only moves when somebody WRITES a schedule or an override, and the
 * published document also changes on a date boundary with no write at all:
 *
 *  - a ranged `ScheduleVersion` reaches its `validFrom` and starts resolving, so
 *    the same block UIDs render with different times, rules and titles;
 *  - the override window (`today ± 30/90`) slides an override in or out.
 *
 * Take the naive route and a subscriber sees a genuinely different VEVENT whose
 * SEQUENCE has not advanced and whose DTSTAMP claims it was last revised weeks
 * ago. RFC 5546 §2.1.4 makes SEQUENCE the significant-change signal, so clients
 * that dedupe on (UID, SEQUENCE) discard the update — the calendar silently
 * freezes on a retired schedule. That failure is invisible from the server.
 *
 * So both components fold in the render DAY. Both terms are monotonic (revisions
 * only increase, days only advance), so their sum is too — which is all SEQUENCE
 * requires. This is emphatically NOT the per-render `new Date()` stamp the
 * design refuses: that one changes on every fetch and makes a conditional GET
 * impossible in principle.
 *
 * TWO COSTS, both deliberate. An untouched calendar's stamp moves once per
 * midnight, so each subscriber takes one non-304 fetch a day — nothing next to
 * an hourly poll. The realer cost is that SEQUENCE advances nightly whether or
 * not anything changed, so it no longer distinguishes "your schedule changed"
 * from "it is tomorrow". That is acceptable HERE and would not be everywhere: a
 * subscription feed is replaced wholesale on each poll, and SEQUENCE only
 * carries decisive weight in iTIP (RFC 5546), which a published calendar never
 * enters. Do not copy this into anything that emails an invitation.
 *
 * The precise alternative, considered and not taken: fold a fingerprint of the
 * RESOLUTION INPUTS — the active `ScheduleVersion.id` plus the override-window
 * bounds — so the stamp moves exactly when the document differs. It needs those
 * inputs threaded from the render, which the foundation cannot see, and it buys
 * a signal this feed does not spend. Revisit it if Pendi ever emits iTIP.
 *
 * `renderDate` is the LOCAL date the feed is being rendered for; `at` is the UTC
 * instant of that date's start. East of UTC that instant leads the viewer's wall
 * clock by their offset, so anything emitting an HTTP `Last-Modified` from it
 * must clamp to now — a future `Last-Modified` breaks heuristic freshness.
 *
 * @throws if `renderDate` is not `YYYY-MM-DD`. Silently falling back would drop
 * `sequence` by ~20,000 (the whole day term) and hand back a raw, possibly
 * non-ISO `at` for a REQUIRED property — a SEQUENCE regression is exactly the
 * failure this function exists to prevent, and `/plans/:date.ics` takes its date
 * from the caller.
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
  // modern render day already dominates it, so `at` is the day start either way.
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
 * Options for {@link scheduleToICS}.
 *
 * A discriminated union rather than a flag bag so the compiler enforces the salt
 * in busy mode: there must be no code path where the redactor falls back to
 * publishing raw block uids, because those encode user labels
 * (`goal-<label-slug>`, `commit-<label-slug>`).
 *
 * DECLARED IN THE FOUNDATION, deliberately: the renderer track and the transport
 * track both build against this signature, and if each authored its own they
 * would collide on this file. Both fields are now honoured — see
 * {@link redactToBusy} for `detail` and {@link stampRevision} for `revision`.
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

/** The calendar name a busy render publishes, so SUMMARY can stay terse. */
const BUSY_CAL_NAME = 'Pendi — Busy';

/**
 * The ONLY properties a busy VEVENT may inherit from the full render. SUMMARY
 * and TRANSP are absent because {@link redactToBusy} writes them itself, after
 * this list has done its work.
 *
 * An ALLOW-LIST, applied as one post-pass over the FINISHED document rather than
 * a set of `if (!busy)` guards sprinkled through the builders. The difference is
 * the whole point: a property somebody adds to the full renderer tomorrow —
 * LOCATION, ATTENDEE, a URL back into the app — is absent from this set and is
 * therefore dropped without anyone remembering it exists. It fails CLOSED. A
 * deny-list, or per-property guards, fail OPEN: the new property ships to a
 * world-readable URL and nothing complains.
 *
 * `ics.spec.ts` restates this list instead of importing it and asserts a real
 * render is a subset of its copy. So widening THIS set is what has to be
 * argued for: do it without widening the spec's copy and the build breaks,
 * which puts the decision in front of a human at the only moment it matters.
 *
 * NOTE THE ABSENCE OF `STATUS`. Free/busy time keys off TRANSP (RFC 5545
 * §3.8.2.7), which is what we set; STATUS says something else entirely. STATUS
 * of CONFIRMED asserts a level of commitment a Pendi block does not have, and
 * TENTATIVE invites clients to render the block as not-really-busy, which is the
 * opposite of what a busy feed is for. Neither is needed, so neither is emitted.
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
 * Block uids encode user labels — `schedule.ts` builds `goal-${slug(label)}` and
 * `commit-${slug(label)}` — so a public feed that published them raw would say
 * `UID:goal-therapy-tuesdays@pendi.io` to anyone holding the URL and defeat the
 * entire feature. Hashing under the feed's own secret salt keeps the uid stable
 * for the subscriber (so clients update rather than duplicate events) while
 * making it useless to anyone else, and makes uids uncorrelatable BETWEEN feeds.
 *
 * The NUL separator makes the salt/uid boundary unambiguous, so no
 * (salt, uid) pair can collide with a different one by concatenating the same
 * way. 128 bits of the digest is far more than a collision-free uid namespace
 * needs and keeps the line short.
 *
 * The input is the UID **as rendered** — a master and its RECURRENCE-ID override
 * carry byte-identical UIDs by construction, so they hash to the same opaque uid
 * and stay linked as one series.
 */
const busyUid = (uidSalt: string, renderedUid: string): string =>
  `busy-${createHash('sha256')
    .update(uidSalt, 'utf8')
    .update('\0', 'utf8')
    .update(renderedUid, 'utf8')
    .digest('hex')
    .slice(0, 32)}@pendi.io`;

/**
 * Reduce one finished VEVENT to "this person is busy": nothing but times and
 * recurrence survive, the uid becomes opaque, the title becomes `Busy`.
 *
 * Applied to the assembled component — masters, RECURRENCE-ID overrides and
 * one-off adds all go through the same pass, so there is no shape of event that
 * can miss it.
 */
function redactToBusy(
  ve: InstanceType<typeof ICAL.Component>,
  uidSalt: string,
): void {
  const renderedUid = String(ve.getFirstPropertyValue('uid') ?? '');
  // Snapshot the names BEFORE removing anything. `getAllProperties()` hands back
  // a view over the underlying jCal array; removing while iterating it mutates
  // the thing being iterated and silently skips entries — which here means a
  // property survives into a public feed.
  const present = new Set(ve.getAllProperties().map((p) => p.name));
  for (const name of present) {
    if (!BUSY_ALLOWED_PROPERTIES.has(name)) ve.removeAllProperties(name);
  }
  ve.updatePropertyWithValue('uid', busyUid(uidSalt, renderedUid));
  ve.updatePropertyWithValue('summary', 'Busy');
  ve.updatePropertyWithValue('transp', 'OPAQUE');
}

/**
 * The UTC stamp a render is pinned to: the feed's revision instant when it has
 * one, otherwise the render clock.
 *
 * A malformed `at` degrades to the render clock rather than emitting an invalid
 * DTSTAMP — the property is REQUIRED, so junk there is worse than an unstable
 * body.
 */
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
 * Pin a VEVENT to the document's revision.
 *
 * LAST-MODIFIED is the same instant as DTSTAMP by construction (RFC 5545
 * §3.8.7.2 defines DTSTAMP, absent a METHOD, as when the information was last
 * revised — so for a published calendar the two ARE the same fact), and SEQUENCE
 * is the feed's counter. Without this every render carries `new Date()` and no
 * two responses are byte-identical, which makes a conditional GET impossible in
 * principle: an ETag over the body never matches, and every subscriber
 * re-downloads the whole calendar every hour forever.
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
 * RFC 5545 §3.8.5.3 makes DTSTART itself the first occurrence of the recurrence
 * set, whatever BYDAY says — clients do not filter it against the rule. So
 * anchoring every block on `schedule.validFrom` (which `plans.service` sets to
 * the day the base schedule was built) publishes a phantom occurrence whenever
 * that day isn't one the rule admits: save your profile on a Sunday with a
 * Mon–Fri commitment and every subscriber renders a Sunday instance that
 * Pendi's own resolver says does not exist. It can't even be suppressed with an
 * EXDATE, because Pendi never generates that instance for the user to override.
 *
 * `ical.js`'s own iterator is the authority for "does this rule admit this
 * date": it returns the anchor unchanged when the rule admits it and advances
 * to the next admitted date when it doesn't, across every RRULE shape it can
 * parse. Hand-rolled weekday math would re-derive a subset of that — and note
 * `@pendi/engine`'s `occursOn` is emphatically not usable here: it silently
 * answers "every day" for any rule beyond FREQ=DAILY / FREQ=WEEKLY;BYDAY.
 */
function firstOccurrence(
  recur: InstanceType<typeof ICAL.Recur>,
  anchor: InstanceType<typeof ICAL.Time>,
): InstanceType<typeof ICAL.Time> {
  try {
    // An exhausted or unparseable rule yields null; publishing the raw anchor is
    // then strictly better than dropping the block out of the feed.
    return recur.iterator(anchor).next() ?? anchor;
  } catch {
    return anchor;
  }
}

/** A recurring master VEVENT for one block, anchored on the first date on or
 *  after `anchorDate` that the block's own RRULE actually admits. */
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
 * RECURRENCE-ID override (modify), or a standalone event (add).
 *
 * ONE renderer, two detail levels — never a `scheduleToBusyICS` twin. The
 * recurrence machinery below is hard-won: {@link firstOccurrence}'s DTSTART
 * anchoring, the EXDATE / RECURRENCE-ID / add layering, the external-block
 * exclusion. A parallel copy would drift from it, and for the public feed the
 * drift mode is a privacy leak. `busy` is therefore a post-pass over exactly the
 * same document, not a second path through the same problem.
 *
 * Imported external blocks are excluded — see {@link EXTERNAL_BLOCK_UID_PREFIX}.
 * THAT EXCLUSION HOLDS IN BUSY MODE TOO, and the honest consequence is that the
 * public feed UNDER-REPORTS how busy the user is: an imported meeting occupies
 * real time that the feed shows as free. Both reasons to keep it survive the
 * move to free/busy. Republishing a third party's meeting times to a
 * world-readable URL is a disclosure Pendi has no consent for — the user
 * consented to importing that calendar, not to broadcasting it — and dropping
 * the filter would reopen the echo loop the prefix exists to close, where a
 * calendar Pendi imports from also subscribes back to Pendi. The settings copy
 * has to say so; a feed that quietly under-reports is a feature, a feed that
 * under-reports and claims otherwise is a bug.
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
    // An override that targets (or adds) an imported event never publishes —
    // its master isn't in `byUid` either, so `modify`/`exclude` already fall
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
      // re-state everything the master carried — without this the day the user
      // nudged a block loses its category and reads as uncategorised.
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

  // ONE post-pass over the finished document. Both steps run here, after every
  // builder above has had its say, precisely so neither can be forgotten by
  // whoever adds the next kind of event.
  for (const ve of cal.getAllSubcomponents('vevent')) {
    if (opts.revision) stampRevision(ve, opts.revision, stamp);
    if (busy) redactToBusy(ve, busy.uidSalt);
  }

  return cal.toString();
}

/**
 * A single expanded day as plain (non-recurring) events. Imported external
 * blocks are excluded — see {@link EXTERNAL_BLOCK_UID_PREFIX}.
 *
 * @deprecated Only `GET /plans/:date.ics` calls this — a one-shot download that
 * never updates, which no client uses. It goes when that route does. Deliberately
 * NOT given `detail`/`revision`: a downloaded file has no subscriber to keep
 * stable and no public URL to redact for.
 */
export function dayToICS(plan: GeneratedDayPlan): string {
  const cal = newCalendar(`Pendi — ${plan.date}`);
  const stamp = nowStamp();
  for (const b of plan.blocks) {
    if (isExternalBlockUid(b.uid)) continue;
    const ve = new ICAL.Component('vevent');
    ve.updatePropertyWithValue('uid', `${b.id}@pendi.io`);
    ve.updatePropertyWithValue('dtstamp', stamp);
    ve.updatePropertyWithValue('dtstart', localTime(b.start));
    ve.updatePropertyWithValue('dtend', localTime(b.end));
    ve.updatePropertyWithValue('summary', b.title);
    if (b.recommendation)
      ve.updatePropertyWithValue('description', b.recommendation);
    ve.updatePropertyWithValue('categories', b.kind);
    cal.addSubcomponent(ve);
  }
  return cal.toString();
}
