import { Injectable, Logger } from '@nestjs/common';
import {
  TRACKER_SIGNALS,
  type TrackerSignalSpec,
  type TrackerSystem,
} from '@pendi/types';
import { deriveTrackerSpec, type TrackerDerivePorts } from '@pendi/engine';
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

const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
/** Shift a `YYYY-MM-DD` by whole UTC days (the recent-counterparty lookback). */
function shiftDay(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

/**
 * Reads a `derived` tracker's ambient signal into a per-day `{ day: count }`
 * series, on demand — nothing is stored. A spec folds MANY sources (inline,
 * a referenced group's members, and dynamic-filter expansions) by its
 * `aggregate` (sum / any / distinct / max). The expand/dispatch/fold/clamp
 * ORCHESTRATION lives in `@pendi/engine` (`deriveTrackerSpec`), shared verbatim
 * with the on-device layer so the two can't drift; this service only binds the
 * NestJS repos + `PlansService` into the engine's data port.
 */
@Injectable()
export class TrackerDeriveService {
  private readonly logger = new Logger(TrackerDeriveService.name);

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

  /** Bind the server's repos + plan service into the engine's data port. */
  private portsFor(userId: string): TrackerDerivePorts {
    return {
      planBalanceHistory: (from, to) =>
        this.plans.balanceHistory(userId, from, to),
      messagesSent: (fromTs, toTs, conv) =>
        this.messages.sentBetween(userId, fromTs, toTs, conv),
      messagesReceived: (fromTs, toTs, conv) =>
        this.messages.receivedBetween(userId, fromTs, toTs, conv),
      reactionsGiven: (fromTs, toTs) =>
        this.reactions.givenBetween(userId, fromTs, toTs),
      storiesPosted: (fromTs, toTs) =>
        this.stories.postedBetween(userId, fromTs, toTs),
      readsBetween: (fromTs, toTs) =>
        this.reads.readBetween(userId, fromTs, toTs),
      libraryCreated: (fromTs, toTs, kind) =>
        this.library.createdBetween(userId, fromTs, toTs, kind),
      pursuit: (ref) => this.pursuits.get(userId, ref),
      project: (ref) => this.projects.get(userId, ref),
      trackedMedia: () => this.media.listByUser(userId),
      counterSeries: (kind, refs, from, to) =>
        this.counters.seriesByRefs(userId, kind, refs, from, to),
      group: (groupId) => this.groups.get(userId, groupId),
      warn: (msg) => this.logger.warn(msg),
    };
  }

  /** The public entry: fold every effective source of `spec` into one series. */
  deriveSpec(
    userId: string,
    spec: TrackerSignalSpec,
    from: string,
    to: string,
    tzOffsetMin: number,
  ): Promise<Record<string, number>> {
    return deriveTrackerSpec(
      this.portsFor(userId),
      spec,
      from,
      to,
      tzOffsetMin,
    );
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
      case 'messages': {
        // Recent DM counterparties (people) — the "family" building blocks. Only
        // `messages` offers a ref: its derivation scopes by conversation, whereas
        // `reactions` (no `refKind` in the catalog) buckets ALL reactions and would
        // ignore a picked person, so it deliberately offers none.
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
