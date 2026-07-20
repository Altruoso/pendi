// The tracker derivation ORCHESTRATION, shared by the server
// (`TrackerDeriveService`) and the native on-device layer (`local-api`) so both
// expand, dispatch, fold and clamp IDENTICALLY — the whole point of the ambient
// system is that its doors can never drift. Data access is abstracted behind a
// `TrackerDerivePorts` the caller binds to a user + runtime (NestJS repos +
// PlansService on the server; @pendi/data repos + local balance recompute on
// device). No DB or framework here — only the fold logic.
import type {
  BalanceDay,
  TrackerGroup,
  TrackerSignal,
  TrackerSignalSpec,
  TrackerSystem,
} from "@pendi/types";
import { CAPTURED_SYSTEMS } from "@pendi/types";
import {
  balanceToCounts,
  bucketByDay,
  bucketDistinctByDay,
  foldSeries,
} from "./tracker-signals";

/** Never expand a single spec past this many concrete sources — a runaway
 *  "any of…" filter (thousands of tracked items) would otherwise fan out into
 *  thousands of sub-series. Truncation is REPORTED via `ports.warn`, never silent. */
export const MAX_TRACKER_SOURCES = 500;

const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
/** Shift a `YYYY-MM-DD` by whole days in UTC (only used to WIDEN the read window
 *  by ±1 day so a local-tz boundary near midnight isn't clipped before bucketing). */
function shiftDay(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

/**
 * The data a tracker derivation reads, abstracted so the server and native share
 * ONE orchestration. Each method is already bound to a single user by the caller.
 * A runtime that lacks a source (a single-user device has no social history)
 * returns an empty result — the dispatch stays identical, the data is just empty.
 */
export interface TrackerDerivePorts {
  /** Day-plan balance history over the LOCAL day range [from, to]. */
  planBalanceHistory(from: string, to: string): Promise<BalanceDay[]>;
  /** Messages the user SENT in [fromTs, toTs], optionally one conversation. */
  messagesSent(
    fromTs: string,
    toTs: string,
    conversation?: string,
  ): Promise<Array<{ createdAt: string; conversation: string }>>;
  /** Messages OTHERS sent the user in [fromTs, toTs] — the inbound mirror.
   *  Scoped to one conversation it reads as "messages they've sent me". */
  messagesReceived(
    fromTs: string,
    toTs: string,
    conversation?: string,
  ): Promise<Array<{ createdAt: string; conversation: string }>>;
  reactionsGiven(
    fromTs: string,
    toTs: string,
  ): Promise<Array<{ createdAt: string }>>;
  storiesPosted(
    fromTs: string,
    toTs: string,
  ): Promise<Array<{ publishedAt: string }>>;
  readsBetween(
    fromTs: string,
    toTs: string,
  ): Promise<Array<{ readAt: string }>>;
  libraryCreated(
    fromTs: string,
    toTs: string,
    kind?: string,
  ): Promise<Array<{ createdAt: string }>>;
  /** A pursuit's progress log (or null if it isn't this user's). */
  pursuit(
    ref: string,
  ): Promise<{ log: Array<{ at: string; delta: number }> } | null>;
  /** A project's work log (or null if it isn't this user's). */
  project(
    ref: string,
  ): Promise<{ log: Array<{ at: string; deltaMin: number }> } | null>;
  /** The user's tracked media (for expanding an "any of kind=…" media filter). */
  trackedMedia(): Promise<Array<{ id: string; kind: string }>>;
  /** BATCHED capture series for a captured system. With `refs`, returns one series
   *  per requested ref (`ref → day → count`); with `refs` empty, the aggregate
   *  across all refs of the kind under the `""` key. One round-trip, not N. */
  counterSeries(
    kind: string,
    refs: string[],
    from: string,
    to: string,
  ): Promise<Record<string, Record<string, number>>>;
  /** A reusable group by id (its members expand into per-source signals). */
  group(groupId: string): Promise<TrackerGroup | null>;
  /** Report a non-fatal derivation issue (source cap hit, a source that threw). */
  warn?(message: string): void;
}

const isCaptured = (s: TrackerSystem) => CAPTURED_SYSTEMS.includes(s);

/** The public entry: fold every effective source of `spec` into one per-day series
 *  over [from, to]. Nothing is stored — this runs on read. */
export async function deriveTrackerSpec(
  ports: TrackerDerivePorts,
  spec: TrackerSignalSpec,
  from: string,
  to: string,
  tzOffsetMin: number,
): Promise<Record<string, number>> {
  const sources = await effectiveSources(ports, spec);
  if (sources.length === 0) return {};
  const subs = await deriveSources(ports, sources, from, to, tzOffsetMin);
  const folded = foldSeries(subs, spec.aggregate);
  // Clamp to the requested window — the ±1-day widened UTC reads can spill a
  // boundary day, and foldSeries already drops zeros.
  const out: Record<string, number> = {};
  for (const [day, v] of Object.entries(folded)) {
    if (day >= from && day <= to && v > 0) out[day] = v;
  }
  return out;
}

/** Flatten a spec into concrete single sources: a referenced group's members ∪
 *  inline sources, with media "any of…" filters expanded to one source per show.
 *  A spec that names a group or sources but resolves to NOTHING yields an empty
 *  list (an empty group means "nothing selected", never "the whole system"). */
async function effectiveSources(
  ports: TrackerDerivePorts,
  spec: TrackerSignalSpec,
): Promise<TrackerSignal[]> {
  const raw: TrackerSignal[] = [];
  if (spec.groupId) {
    const g = await ports.group(spec.groupId);
    if (g) {
      for (const m of g.members) {
        raw.push({
          system: spec.system,
          metric: spec.metric,
          ref: m.ref,
          filter: m.filter,
        });
      }
    }
  }
  for (const s of spec.sources ?? []) raw.push(s);

  // The whole-system default applies ONLY when the spec selected nothing at all.
  // If it named a group/sources that came back empty, the answer is an empty
  // series — deriving the entire system would silently widen the tracker.
  const selectionMade =
    Boolean(spec.groupId) || (spec.sources?.length ?? 0) > 0;
  if (raw.length === 0 && !selectionMade) {
    raw.push({ system: spec.system, metric: spec.metric });
  }
  if (raw.length === 0) return [];

  const expanded: TrackerSignal[] = [];
  for (const s of raw) {
    if (s.system === "media" && s.filter && !s.ref) {
      const media = await ports.trackedMedia();
      const kind = s.filter.kind;
      for (const m of media) {
        if (!kind || m.kind === kind) {
          expanded.push({ system: s.system, metric: s.metric, ref: m.id });
        }
      }
    } else {
      expanded.push(s);
    }
  }
  if (expanded.length > MAX_TRACKER_SOURCES) {
    ports.warn?.(
      `tracker: ${expanded.length} sources exceed the ${MAX_TRACKER_SOURCES} cap; deriving the first ${MAX_TRACKER_SOURCES}.`,
    );
    return expanded.slice(0, MAX_TRACKER_SOURCES);
  }
  return expanded;
}

/** Resolve every concrete source to a per-day sub-series (kept SEPARATE, never
 *  pre-summed, so `distinct`/`any` can see per-source presence). Captured-system
 *  sources are BATCHED into one query per system; the plan balance history is
 *  fetched at most once even when many plan metrics are folded. */
async function deriveSources(
  ports: TrackerDerivePorts,
  sources: TrackerSignal[],
  from: string,
  to: string,
  tz: number,
): Promise<Array<Record<string, number>>> {
  const fromTs = `${shiftDay(from, -1)}T00:00:00.000Z`;
  const toTs = `${shiftDay(to, 1)}T23:59:59.999Z`;

  // Fetch the plan balance window at most once for the whole fold.
  let planDaysPromise: Promise<BalanceDay[]> | undefined;
  const planDays = () =>
    (planDaysPromise ??= ports.planBalanceHistory(from, to));

  const subs: Array<Record<string, number>> = [];

  // — Captured systems: one batched query per kind, split back per source. —
  const capturedByKind = new Map<TrackerSystem, TrackerSignal[]>();
  for (const s of sources) {
    if (!isCaptured(s.system)) continue;
    const arr = capturedByKind.get(s.system) ?? [];
    arr.push(s);
    capturedByKind.set(s.system, arr);
  }
  for (const [kind, group] of capturedByKind) {
    const refs = group
      .map((s) => s.ref)
      .filter((r): r is string => typeof r === "string");
    const perRef = refs.length
      ? await ports.counterSeries(kind, refs, from, to).catch((e) => {
          ports.warn?.(`tracker: capture read failed for ${kind}: ${e}`);
          return {} as Record<string, Record<string, number>>;
        })
      : {};
    let aggPromise: Promise<Record<string, number>> | undefined;
    const aggForRefless = () =>
      (aggPromise ??= ports
        .counterSeries(kind, [], from, to)
        .then((r) => r[""] ?? {})
        .catch((e) => {
          ports.warn?.(`tracker: capture read failed for ${kind}: ${e}`);
          return {};
        }));
    for (const s of group) {
      subs.push(s.ref ? (perRef[s.ref] ?? {}) : await aggForRefless());
    }
  }

  // — Dated-history systems: per source (each its own query). —
  const dated = sources.filter((s) => !isCaptured(s.system));
  const datedSubs = await Promise.all(
    dated.map((s) =>
      deriveDated(ports, s, from, to, fromTs, toTs, tz, planDays).catch((e) => {
        ports.warn?.(`tracker: source ${s.system}/${s.metric} failed: ${e}`);
        return {} as Record<string, number>;
      }),
    ),
  );
  subs.push(...datedSubs);

  return subs;
}

/** Derive ONE dated-history source (ref-specific or ref-less). */
async function deriveDated(
  ports: TrackerDerivePorts,
  signal: TrackerSignal,
  from: string,
  to: string,
  fromTs: string,
  toTs: string,
  tz: number,
  planDays: () => Promise<BalanceDay[]>,
): Promise<Record<string, number>> {
  switch (signal.system) {
    case "plan":
      return balanceToCounts(await planDays(), signal.metric);
    case "messages": {
      if (signal.metric === "received") {
        const rows = await ports.messagesReceived(fromTs, toTs, signal.ref);
        return bucketByDay(
          rows.map((r) => ({ at: r.createdAt })),
          tz,
        );
      }
      const rows = await ports.messagesSent(fromTs, toTs, signal.ref);
      if (signal.metric === "conversations") {
        return bucketDistinctByDay(
          rows.map((r) => ({ at: r.createdAt, key: r.conversation })),
          tz,
        );
      }
      return bucketByDay(
        rows.map((r) => ({ at: r.createdAt })),
        tz,
      );
    }
    case "reactions": {
      const rows = await ports.reactionsGiven(fromTs, toTs);
      return bucketByDay(
        rows.map((r) => ({ at: r.createdAt })),
        tz,
      );
    }
    case "stories": {
      const rows = await ports.storiesPosted(fromTs, toTs);
      return bucketByDay(
        rows.map((r) => ({ at: r.publishedAt })),
        tz,
      );
    }
    case "reader": {
      const rows = await ports.readsBetween(fromTs, toTs);
      return bucketByDay(
        rows.map((r) => ({ at: r.readAt })),
        tz,
      );
    }
    case "library": {
      const rows = await ports.libraryCreated(
        fromTs,
        toTs,
        signal.filter?.kind,
      );
      return bucketByDay(
        rows.map((r) => ({ at: r.createdAt })),
        tz,
      );
    }
    case "pursuit": {
      if (!signal.ref) return {};
      const p = await ports.pursuit(signal.ref);
      if (!p) return {};
      // NOTE: a pursuit/project keeps only its last ~100 log entries, so a series
      // reaching further back than that will be short a few of the oldest days.
      // (Mitigation, if it ever bites: dual-write progress into activity_counter.)
      const entries =
        signal.metric === "sessions"
          ? p.log.filter((e) => e.delta > 0).map((e) => ({ at: e.at }))
          : p.log
              .filter((e) => e.delta > 0)
              .map((e) => ({ at: e.at, value: e.delta }));
      return bucketByDay(entries, tz);
    }
    case "project": {
      if (!signal.ref) return {};
      const pr = await ports.project(signal.ref);
      if (!pr) return {};
      return bucketByDay(
        pr.log
          .filter((e) => e.deltaMin > 0)
          .map((e) => ({ at: e.at, value: e.deltaMin })),
        tz,
      );
    }
    default:
      // A captured system reaching here means the caller mis-partitioned; the
      // capture branch in deriveSources owns rhythm/commitment/amenity/media.
      return {};
  }
}
