import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  CreatePursuitRequest,
  FinishPushRequest,
  FinishPushResponse,
  LogPursuitProgressRequest,
  PromotePursuitRequest,
  Pursuit,
  PursuitLogEntry,
  PursuitSuggestion,
  PursuitSuggestionsResponse,
  TrackedMedia,
  UpdatePursuitRequest,
} from '@pendi/types';
import {
  applyProgressLog,
  classifyGameHeuristic,
  composeFinishPush,
  goalDistanceOf,
  inCompletionCooldown,
  isComfortGame,
  natureDefaultsForKind,
  pursuitPushUid,
  resolveSchedule,
  FINISH_PUSH_PRIORITY,
  PURSUIT_TUNING,
} from '@pendi/engine';
import { PursuitRepository } from './pursuits.repository';
import { TrackedMediaRepository } from '../media/media.repository';
import { HltbProvider } from '../media/providers/hltb.provider';
import { ScheduleRepository } from '../plans/plans.repository';
import { ProfileRepository } from '../profile/profile.repository';
import { PlansService, addDays, today } from '../plans/plans.service';

/** Default minutes-per-unit when the media metadata doesn't say. */
const EPISODE_FALLBACK_MIN = 24;
const CHAPTER_MIN = 8;
const PAGE_MIN = 2;

/** Kinds that publish over time — the only ones "still airing" can describe. */
const SERIAL_KINDS = new Set<TrackedMedia['kind']>([
  'anime',
  'tv',
  'manga',
  'webtoon',
  'fiction',
]);

/**
 * Pursuits — the one mutation path for the Goals tab (REST and the chat tools
 * both come through here, like PlansService). Progress math lives in
 * @pendi/engine (`applyProgressLog`, `composeFinishPush`) so the embedded
 * local mode behaves identically.
 */
@Injectable()
export class PursuitsService {
  constructor(
    private readonly pursuits: PursuitRepository,
    private readonly trackedMedia: TrackedMediaRepository,
    private readonly schedules: ScheduleRepository,
    private readonly profiles: ProfileRepository,
    private readonly plans: PlansService,
    private readonly hltb: HltbProvider,
  ) {}

  /**
   * Games tracked while HLTB's endpoint was broken (or before the pace map
   * existed) carry no hours — fetch them now and persist onto the tracked
   * row so finish lines, chips and the AI pace map all light up. Best-effort:
   * a miss just leaves the game unsized.
   */
  private async healGameHoursFor(
    userId: string,
    media: TrackedMedia,
  ): Promise<TrackedMedia> {
    if (media.kind !== 'game' || media.meta?.hltbMainHours != null) {
      return media;
    }
    const stats = await this.hltb.stats(media.title).catch(() => null);
    if (!stats?.mainHours) return media;
    const meta = {
      ...media.meta,
      hltbMainHours: stats.mainHours,
      ...(stats.mainExtraHours != null
        ? { hltbMainExtraHours: stats.mainExtraHours }
        : {}),
      ...(stats.completionistHours != null
        ? { hltbCompletionistHours: stats.completionistHours }
        : {}),
    };
    await this.trackedMedia.setMeta(userId, media.id, meta).catch(() => {});
    return { ...media, meta };
  }

  list(userId: string): Promise<Pursuit[]> {
    return this.pursuits.listByUser(userId);
  }

  async create(userId: string, req: CreatePursuitRequest): Promise<Pursuit> {
    let progress = req.progress;
    let targetDate = req.targetDate;
    // An eternal practice has no finish line by definition — a total or a
    // target date on one is a contradiction; strip them quietly.
    if (req.kind === 'eternal') {
      progress = { ...progress, total: undefined };
      targetDate = undefined;
    }
    // Endowed progress: a pursuit promoted from tracked media never starts at
    // zero when watch progress already exists (Kivetz 2006; Nunes & Drèze).
    if (req.mediaId && progress.current === 0) {
      const media = (await this.trackedMedia.listByUser(userId)).find(
        (m) => m.id === req.mediaId,
      );
      const watched = media?.watchedEpisodes.length ?? 0;
      if (
        watched > 0 &&
        (progress.unit === 'episodes' || progress.unit === 'chapters')
      ) {
        progress = { ...progress, current: watched };
      }
    }
    return this.pursuits.createFor(userId, {
      title: req.title,
      kind: req.kind,
      // The user's tags are canonical; unset falls back to the kind's
      // mechanical preset (story media/practices read personal+leisure,
      // milestones plain personal). Exams arrive tagged obligation.
      nature: req.nature?.length ? req.nature : natureDefaultsForKind(req.kind),
      progress,
      mediaId: req.mediaId,
      imageUrl: req.imageUrl,
      targetDate,
      // Exam scheduling (windows/cadence) — the engine derives rotating
      // practice from this; without it an exam pursuit places nothing.
      exam: req.exam,
      linkedGoalLabel: req.linkedGoalLabel,
      affordances: req.affordances,
      status: 'active',
      log:
        progress.current > 0
          ? [
              {
                at: new Date().toISOString(),
                delta: progress.current,
                note: 'credited at creation',
                source: 'media-sync',
              } satisfies PursuitLogEntry,
            ]
          : [],
      createdAt: new Date().toISOString(),
    });
  }

  async update(
    userId: string,
    id: string,
    patch: UpdatePursuitRequest,
  ): Promise<Pursuit> {
    const existing = await this.pursuits.get(userId, id);
    if (!existing) throw new NotFoundException('No such pursuit');
    const data: Partial<Omit<Pursuit, 'id'>> = { ...patch };
    if (patch.status === 'done' && existing.status !== 'done') {
      data.completedAt = new Date().toISOString();
    }
    const updated = await this.pursuits.patch(userId, id, data);
    if (!updated) throw new NotFoundException('No such pursuit');
    if (patch.status && patch.status !== 'done' && existing.completedAt) {
      await this.pursuits.clearCompletion(userId, id);
      return { ...updated, completedAt: undefined };
    }
    return updated;
  }

  async remove(userId: string, id: string): Promise<void> {
    await this.pursuits.remove(userId, id);
  }

  /** Record progress — the explicit act (Harkin 2016). Accepts a signed
   *  delta or an absolute `current`; clamping/completion is engine logic. */
  async logProgress(
    userId: string,
    id: string,
    req: LogPursuitProgressRequest,
    source: PursuitLogEntry['source'] = 'user',
  ): Promise<Pursuit> {
    let pursuit = await this.pursuits.get(userId, id);
    if (!pursuit) throw new NotFoundException('No such pursuit');
    // The finish line can move in the same breath ("going for 100% — 181h"):
    // re-aim total before applying the log so clamping uses the new line.
    if (req.total != null && req.total !== pursuit.progress.total) {
      pursuit = {
        ...pursuit,
        progress: { ...pursuit.progress, total: req.total },
      };
    }
    const delta = req.delta ?? (req.current ?? 0) - pursuit.progress.current;
    const next = applyProgressLog(pursuit, {
      at: new Date().toISOString(),
      delta,
      note: req.note,
      source,
    });
    const updated = await this.pursuits.patch(userId, id, {
      progress: next.progress,
      log: next.log,
      status: next.status,
      ...(next.completedAt ? { completedAt: next.completedAt } : {}),
    });
    if (!updated) throw new NotFoundException('No such pursuit');
    // A correction re-opened a done pursuit → unset the stamp explicitly.
    if (pursuit.completedAt && !next.completedAt) {
      await this.pursuits.clearCompletion(userId, id);
      return { ...updated, completedAt: undefined };
    }
    return updated;
  }

  /** Persist a drag-to-reorder: each owned id's position becomes its
   *  `sortOrder`. Unknown/foreign ids are ignored (a card deleted mid-drag
   *  must not fail the drop). */
  async reorder(userId: string, ids: string[]): Promise<Pursuit[]> {
    const owned = new Set(
      (await this.pursuits.listByUser(userId)).map((p) => p.id),
    );
    await Promise.all(
      ids
        .filter((id) => owned.has(id))
        .map((id, i) => this.pursuits.patch(userId, id, { sortOrder: i })),
    );
    return this.pursuits.listByUser(userId);
  }

  /** Promote a tracked media item — kind/unit/total derived from its
   *  metadata, existing watch progress credited. Idempotent per item. */
  async promoteFromMedia(
    userId: string,
    req: PromotePursuitRequest,
  ): Promise<Pursuit> {
    const existing = await this.pursuits.byMediaId(userId, req.mediaId);
    if (existing) return existing;
    let media = (await this.trackedMedia.listByUser(userId)).find(
      (m) => m.id === req.mediaId,
    );
    if (!media) throw new NotFoundException('No such tracked item');
    media = await this.healGameHoursFor(userId, media);
    return this.create(userId, {
      title: media.title,
      kind: kindOf(media),
      // Watching/playing/reading tracked media is restorative play unless
      // the user says otherwise (the pro gamer edits the card).
      nature: ['personal', 'leisure'],
      progress: derivedProgress(media),
      mediaId: media.id,
      imageUrl: media.imageUrl,
      targetDate: req.targetDate,
      linkedGoalLabel: req.linkedGoalLabel,
    });
  }

  /**
   * Promote candidates: finite, non-completed tracked items that aren't
   * pursuits yet — plus profile game amenities that look finishable. Fully
   * deterministic; `aiAvailable` only reports whether the classifier could
   * polish further asks.
   */
  async suggestions(
    userId: string,
    aiAvailable: boolean,
  ): Promise<PursuitSuggestionsResponse> {
    const [trackedRaw, pursuits, profile] = await Promise.all([
      this.trackedMedia.listByUser(userId).catch(() => [] as TrackedMedia[]),
      this.pursuits.listByUser(userId),
      this.profiles.get(userId),
    ]);
    // Games tracked without HLTB hours get a backfill attempt (a few per
    // visit — best-effort, the rest catch up next time).
    let heals = 0;
    const tracked = await Promise.all(
      trackedRaw.map(async (m) => {
        if (m.kind !== 'game' || m.meta?.hltbMainHours != null || heals >= 3) {
          return m;
        }
        heals += 1;
        return this.healGameHoursFor(userId, m);
      }),
    );
    const taken = new Set(
      pursuits.map((p) => p.mediaId).filter((v): v is string => v != null),
    );
    // Finite items always qualify. "Ongoing" is a serialized-media state —
    // a show or comic still publishing qualifies once the user is actually
    // watching it (open finish line that arrives whenever the show's does).
    // A game is NEVER ongoing: no HLTB hours just means no estimate yet.
    const finite = (m: TrackedMedia) =>
      m.meta?.episodes != null || m.meta?.hltbMainHours != null;
    const suggestions: PursuitSuggestion[] = tracked
      .filter(
        (m) =>
          !m.completedAt &&
          !taken.has(m.id) &&
          (finite(m) ||
            m.kind === 'game' ||
            (m.kind !== 'movie' && m.watchedEpisodes.length > 0)),
      )
      // Real finish lines lead; open-ended journeys follow.
      .sort((a, b) => Number(finite(b)) - Number(finite(a)))
      .map((m) => ({
        title: m.title,
        kind: kindOf(m),
        mediaId: m.id,
        imageUrl: m.imageUrl,
        progress: derivedProgress(m),
        blurb: !finite(m)
          ? m.kind === 'game'
            ? `No playtime estimate yet — set your own finish line and pace it.`
            : SERIAL_KINDS.has(m.kind)
              ? `Still airing and you're with it — keep the journey logged?`
              : `You're already partway in — make finishing it official?`
          : m.watchedEpisodes.length > 0
            ? `You're already partway in — make finishing it official?`
            : `It has a real ending — track the journey there?`,
      }));

    // Game amenities that look finishable (mislabeled stories) get a gentle
    // cross-suggestion the other way.
    const pursuitTitles = new Set(
      pursuits.map((p) => p.title.toLowerCase().trim()),
    );
    for (const a of profile?.amenities ?? []) {
      if (a.category !== 'game' || a.openEnded) continue;
      if (pursuitTitles.has(a.label.toLowerCase().trim())) continue;
      if (classifyGameHeuristic(a.label).disposition !== 'either') continue;
      suggestions.push({
        title: a.label,
        kind: 'finish-game',
        imageUrl: a.imageUrl,
        progress: { unit: 'hours', current: 0, minPerUnit: 60 },
        blurb: `If ${a.label} has an ending you're working toward, Pendi can pace it with you.`,
      });
    }
    return { aiAvailable, suggestions: suggestions.slice(0, 12) };
  }

  /**
   * Book a finish push: a temporary higher-priority ranged schedule version
   * reserving entertainment time for a near-complete pursuit. User-initiated
   * only; eligibility is the goal gradient (`d_t ≤ 0.25`), and a fresh
   * completion holds a short cooldown (the win breathes).
   */
  async planFinishPush(
    userId: string,
    id: string,
    req: FinishPushRequest,
    source: 'user' | 'llm' = 'user',
  ): Promise<FinishPushResponse> {
    const [pursuit, all, profile] = await Promise.all([
      this.pursuits.get(userId, id),
      this.pursuits.listByUser(userId),
      this.profiles.get(userId),
    ]);
    if (!pursuit) throw new NotFoundException('No such pursuit');
    if (!profile) throw new NotFoundException('No profile yet');
    if (pursuit.status !== 'active') {
      throw new BadRequestException('Only an active pursuit can get a push.');
    }
    if (req.to < req.from) {
      throw new BadRequestException('The range ends before it starts.');
    }
    const d = goalDistanceOf(pursuit);
    if (d == null) {
      throw new BadRequestException(
        pursuit.kind === 'eternal'
          ? 'An eternal practice has no finish line to push toward — that is the point of it.'
          : 'Give this pursuit a measurable total first — a push needs to know how much is left.',
      );
    }
    if (d > PURSUIT_TUNING.pushMaxDistance) {
      throw new BadRequestException(
        `A finish push is for the home stretch (last ~${Math.round(PURSUIT_TUNING.pushMaxDistance * 100)}%) — you're ~${Math.round(d * 100)}% from the end. Regular sessions will get you there.`,
      );
    }
    if (inCompletionCooldown(all, req.from)) {
      throw new BadRequestException(
        'Something just got finished — let the win breathe for a few days before the next push.',
      );
    }
    if (isComfortGame(pursuit)) {
      throw new BadRequestException(
        `You're well past the estimate on ${pursuit.title} — if it's become a place you return to, that's a comfort game, and it doesn't need a push. If the ending is truly the aim, re-aim the finish line first.`,
      );
    }

    const blocks = await this.plans.resolveBlocks(userId, profile, req.from);
    const composed = composeFinishPush(
      blocks,
      profile,
      pursuit,
      {
        from: req.from,
        to: req.to,
      },
      { dailyMin: req.dailyMin },
    );
    if (composed.days.length === 0) {
      throw new BadRequestException(
        'Those days are too full for a push — try a different stretch, or trim something first.',
      );
    }
    // Honor the engine's range cap in the version bounds.
    const to = addDays(
      req.from,
      Math.min(
        PURSUIT_TUNING.pushMaxRangeDays - 1,
        Math.max(
          0,
          Math.round(
            (Date.parse(`${req.to}T00:00:00Z`) -
              Date.parse(`${req.from}T00:00:00Z`)) /
              86400000,
          ),
        ),
      ),
    );
    const version = await this.plans.appendVersion(userId, {
      blocks: composed.blocks,
      validFrom: req.from,
      validUntil: to,
      priority: FINISH_PUSH_PRIORITY,
      source,
    });
    return {
      versionId: version.id,
      perDayMin: composed.perDayMin,
      days: composed.days,
      pausedUids: composed.pausedUids,
      note: composed.note,
    };
  }

  /**
   * Cancel a push: versions are append-only, so this appends a same-priority
   * version (effective today → the push's end) whose blocks are whatever
   * would be effective WITHOUT push versions — paused blocks return early.
   */
  async cancelFinishPush(userId: string, id: string): Promise<void> {
    const prefix = pursuitPushUid(id);
    const versions = await this.schedules.listByUser(userId);
    const isPushVersion = (blocks: { uid: string }[]) =>
      blocks.some((b) => b.uid.startsWith(prefix));
    const active = versions.filter(
      (v) =>
        isPushVersion(v.blocks) &&
        (v.validUntil == null || v.validUntil >= today()),
    );
    if (active.length === 0) return; // nothing to cancel — fine
    const until = active
      .map((v) => v.validUntil)
      .sort()
      .at(-1);
    const restored = resolveSchedule(
      versions.filter((v) => !isPushVersion(v.blocks)),
      today(),
    );
    if (!restored) return;
    await this.plans.appendVersion(userId, {
      blocks: restored.blocks,
      validFrom: today(),
      validUntil: until ?? today(),
      priority: FINISH_PUSH_PRIORITY,
      source: 'user',
    });
  }
}

/** Pursuit kind for a tracked media item. */
function kindOf(m: TrackedMedia): Pursuit['kind'] {
  if (m.kind === 'game') return 'finish-game';
  if (
    m.kind === 'book' ||
    m.kind === 'manga' ||
    m.kind === 'webtoon' ||
    m.kind === 'fiction'
  )
    return 'finish-book';
  return 'finish-show';
}

/** Unit/total/minPerUnit derived from media metadata; watch progress credited. */
function derivedProgress(m: TrackedMedia): Pursuit['progress'] {
  const watched = m.watchedEpisodes.length;
  if (m.kind === 'game') {
    return {
      unit: 'hours',
      current: 0,
      total: m.meta?.hltbMainHours ?? undefined,
      minPerUnit: 60,
    };
  }
  if (m.kind === 'movie') {
    const hours =
      m.meta?.runtimeMin != null
        ? Math.round((m.meta.runtimeMin / 60) * 10) / 10
        : 2;
    return { unit: 'hours', current: 0, total: hours, minPerUnit: 60 };
  }
  if (m.kind === 'manga' || m.kind === 'webtoon' || m.kind === 'fiction') {
    return {
      unit: 'chapters',
      current: watched,
      total: m.meta?.episodes ?? undefined,
      minPerUnit: CHAPTER_MIN,
    };
  }
  if (m.kind === 'book') {
    return { unit: 'pages', current: 0, minPerUnit: PAGE_MIN };
  }
  return {
    unit: 'episodes',
    current: watched,
    total: m.meta?.episodes ?? undefined,
    minPerUnit: m.meta?.runtimeMin ?? EPISODE_FALLBACK_MIN,
  };
}
