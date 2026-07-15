import { Injectable } from '@nestjs/common';
import {
  TRACKER_SIGNALS,
  type TrackerSignal,
  type TrackerSignalSpec,
  type TrackerSystem,
} from '@pendi/types';
import {
  balanceToCounts,
  bucketByDay,
  bucketDistinctByDay,
  foldSeries,
} from '@pendi/engine';
import {
  ActivityCounterRepository,
  ItemReadRepository,
  LibraryRepository,
  MessageReactionRepository,
  MessageRepository,
  ProjectRepository,
  PursuitRepository,
  RhythmRepository,
  StoryRepository,
  TrackedMediaRepository,
  TrackerGroupRepository,
} from '@pendi/data';
import { PlansService } from '../plans/plans.service';
import { ProfileRepository } from '@pendi/data';

/** Systems whose per-day series lives in the generic capture table. */
const CAPTURED = new Set<TrackerSystem>([
  'rhythm',
  'commitment',
  'amenity',
  'media',
]);

const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
function shiftDay(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

/**
 * Reads a `derived` tracker's ambient signal into a per-day `{ day: count }`
 * series, on demand — nothing is stored. A spec folds MANY sources (inline,
 * a referenced group's members, and dynamic-filter expansions) by its
 * `aggregate` (sum / any / distinct / max). Systems with dated history are
 * queried + bucketed (local day via the caller's tz offset); historyless
 * systems read the capture table. Provider-agnostic: one branch per system.
 */
@Injectable()
export class TrackerDeriveService {
  constructor(
    private readonly plans: PlansService,
    private readonly messages: MessageRepository,
    private readonly reactions: MessageReactionRepository,
    private readonly stories: StoryRepository,
    private readonly reads: ItemReadRepository,
    private readonly library: LibraryRepository,
    private readonly pursuits: PursuitRepository,
    private readonly projects: ProjectRepository,
    private readonly media: TrackedMediaRepository,
    private readonly rhythms: RhythmRepository,
    private readonly counters: ActivityCounterRepository,
    private readonly groups: TrackerGroupRepository,
    private readonly profiles: ProfileRepository,
  ) {}

  /** The public entry: fold every effective source of `spec` into one series. */
  async deriveSpec(
    userId: string,
    spec: TrackerSignalSpec,
    from: string,
    to: string,
    tzOffsetMin: number,
  ): Promise<Record<string, number>> {
    const sources = await this.effectiveSources(userId, spec);
    if (sources.length === 0) return {};
    const subs = await Promise.all(
      sources.map((s) =>
        this.deriveOne(userId, s, from, to, tzOffsetMin).catch(() => ({})),
      ),
    );
    const folded = foldSeries(subs, spec.aggregate);
    // Clamp to the requested window (widened UTC reads can spill a boundary day).
    const out: Record<string, number> = {};
    for (const [day, v] of Object.entries(folded)) {
      if (day >= from && day <= to && v > 0) out[day] = v;
    }
    return out;
  }

  /** Flatten a spec into concrete single sources: group members + inline sources,
   *  with media filters expanded to one source per matching show. */
  private async effectiveSources(
    userId: string,
    spec: TrackerSignalSpec,
  ): Promise<TrackerSignal[]> {
    const raw: TrackerSignal[] = [];
    if (spec.groupId) {
      const g = await this.groups.get(userId, spec.groupId);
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
    if (raw.length === 0)
      raw.push({ system: spec.system, metric: spec.metric });

    const expanded: TrackerSignal[] = [];
    for (const s of raw) {
      if (s.system === 'media' && s.filter && !s.ref) {
        const ids = await this.mediaIdsForFilter(userId, s.filter);
        for (const ref of ids) {
          expanded.push({ system: s.system, metric: s.metric, ref });
        }
      } else {
        expanded.push(s);
      }
    }
    return expanded.slice(0, 500);
  }

  private async mediaIdsForFilter(
    userId: string,
    filter: Record<string, string>,
  ): Promise<string[]> {
    const rows = await this.media.listByUser(userId);
    const kind = filter.kind;
    return rows.filter((m) => (kind ? m.kind === kind : true)).map((m) => m.id);
  }

  /** Derive ONE concrete source (ref-specific or ref-less, no filter). */
  private async deriveOne(
    userId: string,
    signal: TrackerSignal,
    from: string,
    to: string,
    tz: number,
  ): Promise<Record<string, number>> {
    const fromTs = `${shiftDay(from, -1)}T00:00:00.000Z`;
    const toTs = `${shiftDay(to, 1)}T23:59:59.999Z`;

    switch (signal.system) {
      case 'plan': {
        const days = await this.plans.balanceHistory(userId, from, to);
        return balanceToCounts(days, signal.metric);
      }
      case 'messages': {
        const rows = await this.messages.sentBetween(
          userId,
          fromTs,
          toTs,
          signal.ref,
        );
        if (signal.metric === 'conversations') {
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
      case 'reactions': {
        const rows = await this.reactions.givenBetween(userId, fromTs, toTs);
        return bucketByDay(
          rows.map((r) => ({ at: r.createdAt })),
          tz,
        );
      }
      case 'stories': {
        const rows = await this.stories.postedBetween(userId, fromTs, toTs);
        return bucketByDay(
          rows.map((r) => ({ at: r.publishedAt })),
          tz,
        );
      }
      case 'reader': {
        const rows = await this.reads.readBetween(userId, fromTs, toTs);
        return bucketByDay(
          rows.map((r) => ({ at: r.readAt })),
          tz,
        );
      }
      case 'library': {
        const rows = await this.library.createdBetween(
          userId,
          fromTs,
          toTs,
          signal.filter?.kind,
        );
        return bucketByDay(
          rows.map((r) => ({ at: r.createdAt })),
          tz,
        );
      }
      case 'pursuit': {
        if (!signal.ref) return {};
        const p = await this.pursuits.get(userId, signal.ref);
        if (!p) return {};
        const entries =
          signal.metric === 'sessions'
            ? p.log.filter((e) => e.delta > 0).map((e) => ({ at: e.at }))
            : p.log
                .filter((e) => e.delta > 0)
                .map((e) => ({ at: e.at, value: e.delta }));
        return bucketByDay(entries, tz);
      }
      case 'project': {
        if (!signal.ref) return {};
        const pr = await this.projects.get(userId, signal.ref);
        if (!pr) return {};
        const entries = pr.log
          .filter((e) => e.deltaMin > 0)
          .map((e) => ({ at: e.at, value: e.deltaMin }));
        return bucketByDay(entries, tz);
      }
      default: {
        if (CAPTURED.has(signal.system)) {
          return this.counters.seriesByRange(
            userId,
            signal.system,
            signal.ref,
            from,
            to,
          );
        }
        return {};
      }
    }
  }

  /** The offered ambient-signal catalog (server-authoritative). */
  signalCatalog() {
    return TRACKER_SIGNALS;
  }

  /** Selectable refs for a system's picker — `{ id, label }`. */
  async resolveRefs(
    userId: string,
    system: TrackerSystem,
  ): Promise<Array<{ id: string; label: string }>> {
    switch (system) {
      case 'pursuit': {
        const list = await this.pursuits.listByUser(userId);
        return list.map((p) => ({ id: p.id, label: p.title }));
      }
      case 'project': {
        const list = await this.projects.listByUser(userId);
        return list.map((p) => ({ id: p.id, label: p.title }));
      }
      case 'rhythm': {
        const list = await this.rhythms.listByUser(userId);
        return list.map((r) => ({ id: r.id, label: r.label }));
      }
      case 'media': {
        const list = await this.media.listByUser(userId);
        return list.map((m) => ({ id: m.id, label: m.title }));
      }
      case 'messages':
      case 'reactions': {
        // Recent DM counterparties (people) — the "family" building blocks.
        const rows = await this.messages.sentBetween(
          userId,
          `${shiftDay(this.todayUtc(), -120)}T00:00:00.000Z`,
          `${this.todayUtc()}T23:59:59.999Z`,
        );
        const convs = new Set<string>();
        for (const r of rows)
          if (r.conversation.startsWith('dm:')) convs.add(r.conversation);
        return [...convs].map((id) => ({
          id,
          label: this.dmCounterpartyLabel(userId, id),
        }));
      }
      case 'commitment': {
        const profile = await this.profiles.get(userId);
        return (profile?.commitments ?? []).map((c) => ({
          id: c.id,
          label: c.label,
        }));
      }
      case 'amenity': {
        const profile = await this.profiles.get(userId);
        return (profile?.amenities ?? []).map((a) => ({
          id: a.label,
          label: a.label,
        }));
      }
      default:
        return [];
    }
  }

  private todayUtc(): string {
    const d = new Date();
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }

  /** The other party's id in a `dm:<lo>:<hi>` conversation (best-effort label). */
  private dmCounterpartyLabel(userId: string, conv: string): string {
    const parts = conv.replace(/^dm:/, '').split(':');
    const other = parts.find((p) => p !== userId) ?? parts[0] ?? conv;
    return other;
  }
}
