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
  SetCoverRequest,
  PromotePursuitRequest,
  Pursuit,
  PursuitLogEntry,
  PursuitSuggestionsResponse,
  TrackedMedia,
  UpdatePursuitRequest,
} from '@pendi/types';
import {
  applyProgressLogWithMedia,
  buildSuggestions,
  classifyGameHeuristic,
  composeFinishPush,
  goalDistanceOf,
  inCompletionCooldown,
  isComfortGame,
  natureDefaultsForKind,
  pursuitInputFromMedia,
  pursuitPushUid,
  resolveSchedule,
  FINISH_PUSH_PRIORITY,
  PURSUIT_TUNING,
} from '@pendi/engine';
import { PursuitRepository, type PursuitPatch } from './pursuits.repository';
import { TrackedMediaRepository } from '../media/media.repository';
import { HltbProvider } from '../media/providers/hltb.provider';
import { MediaService } from '../media/media.service';
import { ScheduleRepository } from '../plans/plans.repository';
import { ProfileRepository } from '../profile/profile.repository';
import { PlansService, addDays, today } from '../plans/plans.service';
import { LibraryService } from '../library/library.service';
import { LedgerService } from '../ledger/ledger.service';
import { TimeSlicesService } from '../time-slices/time-slices.service';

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
    private readonly library: LibraryService,
    private readonly media: MediaService,
    /** The one ledger both old log shapes collapse into (issue #180) — a
     *  pursuit is also a legal slice CONTAINER and ledger SUBJECT, so deleting
     *  one has to take both with it. */
    private readonly ledger: LedgerService,
    private readonly timeSlices: TimeSlicesService,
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

  async list(userId: string): Promise<Pursuit[]> {
    return this.library.withCovers(
      userId,
      await this.pursuits.listByUser(userId),
    );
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
    const now = new Date().toISOString();
    // Endowed progress is recorded as an explicit log entry, not a silent
    // starting number, so it can be corrected and audited like any other.
    const endowed: PursuitLogEntry | undefined =
      progress.current > 0
        ? {
            at: now,
            delta: progress.current,
            note: 'credited at creation',
            source: 'media-sync',
          }
        : undefined;
    const created = await this.pursuits.createFor(userId, {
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
      log: endowed ? [endowed] : [],
      createdAt: now,
    });
    // The endowed head start is a real recorded delta, so it belongs in the one
    // ledger too — otherwise a promoted pursuit's ledger opens at zero while
    // its own log opens at six episodes, and the ledger under-reports what the
    // person actually did (issue #180).
    if (endowed) {
      await this.ledger.mirror(userId, {
        at: endowed.at,
        subject: { kind: 'pursuit', id: created.id },
        delta: endowed.delta,
        unit: progress.unit,
        ...(endowed.note ? { note: endowed.note } : {}),
        source: endowed.source,
      });
    }
    return created;
  }

  async update(
    userId: string,
    id: string,
    patch: UpdatePursuitRequest,
  ): Promise<Pursuit> {
    const existing = await this.pursuits.get(userId, id);
    if (!existing) throw new NotFoundException('No such pursuit');
    // `PursuitPatch`, not `Partial<Pursuit>`: a `null` on `targetDate`,
    // `linkedGoalLabel` or `appeal` is a real value here (the person took it
    // off) and must survive to the MERGE, which stores it as the clear.
    const data: PursuitPatch = { ...patch };
    // While a custom cover overrides the display, the wire `imageUrl` is a
    // derived (presigned) url — an edit round-tripping the form must not
    // overwrite the stored provider art with it. Covers change only through
    // the dedicated cover endpoints.
    if (existing.coverItemId != null) delete data.imageUrl;
    if (patch.status === 'done' && existing.status !== 'done') {
      data.completedAt = new Date().toISOString();
    }
    const updated = await this.pursuits.patch(userId, id, data);
    if (!updated) throw new NotFoundException('No such pursuit');
    if (patch.status && patch.status !== 'done' && existing.completedAt) {
      await this.pursuits.clearCompletion(userId, id);
      return this.library.withCover(userId, {
        ...updated,
        completedAt: undefined,
      });
    }
    return this.library.withCover(userId, updated);
  }

  async remove(userId: string, id: string): Promise<void> {
    // A linked cover is the user's own library item — deleting the pursuit
    // drops only the link; the image stays in their library.
    await this.pursuits.remove(userId, id);
    // Its ledger, and any slice that named it as a container or a target, have
    // nothing left to hang off. Best-effort: the pursuit is already gone, and
    // failing here would only leave the caller thinking it wasn't.
    await this.ledger.removeForSubject(userId, id).catch(() => undefined);
    await this.timeSlices.removeForContainer(userId, id).catch(() => undefined);
    await this.timeSlices.removeForTarget(userId, id).catch(() => undefined);
  }

  // ── Covers (docs/GOALS.md — especially standalone pursuits, which have
  //    no provider art at all). A custom cover is a LINK to an owned image
  //    library item; provider alternatives come from the linked media. ─────

  /** Alternative covers for a pursuit: its linked media's source offers
   *  them (posters, banners, artworks); a standalone pursuit has none. */
  async coverOptions(userId: string, id: string): Promise<string[]> {
    const pursuit = await this.pursuits.get(userId, id);
    if (!pursuit) throw new NotFoundException('No such pursuit');
    if (!pursuit.mediaId) return [];
    const media = (await this.trackedMedia.listByUser(userId)).find(
      (m) => m.id === pursuit.mediaId,
    );
    if (!media) return [];
    return this.media.coverOptions(
      media.provider,
      media.externalId,
      media.kind,
    );
  }

  /** Point the cover somewhere: a provider alternative (replaces the art
   *  copied from the linked media, https-only) or an owned image library
   *  item (linked as the custom cover; the asset itself is untouched). */
  async setCover(
    userId: string,
    id: string,
    req: SetCoverRequest,
  ): Promise<Pursuit> {
    const existing = await this.pursuits.get(userId, id);
    if (!existing) throw new NotFoundException('No such pursuit');
    if (req.source === 'provider') {
      if (!req.url.startsWith('https://')) {
        throw new BadRequestException('Cover urls must be https');
      }
      await this.pursuits.patch(userId, id, { imageUrl: req.url });
      // An explicit source pick means "show THIS": it also unlinks any
      // library cover, or the write above would hide behind it invisibly.
      if (existing.coverItemId) {
        await this.pursuits.setCoverItemId(userId, id, null);
      }
    } else {
      if (!(await this.library.canLinkAsCover(userId, req.itemId))) {
        throw new BadRequestException(
          'That library item is not an image of yours',
        );
      }
      await this.pursuits.setCoverItemId(userId, id, req.itemId);
    }
    const fresh = await this.pursuits.get(userId, id);
    if (!fresh) throw new NotFoundException('No such pursuit');
    return this.library.withCover(userId, fresh);
  }

  /** Unlink the custom cover — the pursuit falls back to any provider art.
   *  Unlink only: the image stays in the user's library. */
  async removeCover(userId: string, id: string): Promise<Pursuit> {
    const existing = await this.pursuits.get(userId, id);
    if (!existing) throw new NotFoundException('No such pursuit');
    if (existing.coverItemId) {
      await this.pursuits.setCoverItemId(userId, id, null);
    }
    const fresh = await this.pursuits.get(userId, id);
    if (!fresh) throw new NotFoundException('No such pursuit');
    return fresh;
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
    // A media-linked pursuit logs against its HONEST finish line: a stored
    // total that merely mirrors an open run's listed count is machine-aimed
    // and must not complete at the cour. A total re-aimed in THIS request is
    // the user's own word, so the heuristic stands down for it.
    const linkedMeta =
      req.total == null && pursuit.mediaId
        ? (await this.trackedMedia.listByUser(userId)).find(
            (m) => m.id === pursuit.mediaId,
          )?.meta
        : undefined;
    const delta = req.delta ?? (req.current ?? 0) - pursuit.progress.current;
    const next = applyProgressLogWithMedia(
      pursuit,
      {
        at: new Date().toISOString(),
        delta,
        note: req.note,
        source,
      },
      linkedMeta,
    );
    const updated = await this.pursuits.patch(userId, id, {
      progress: next.progress,
      log: next.log,
      status: next.status,
      ...(next.completedAt ? { completedAt: next.completedAt } : {}),
    });
    if (!updated) throw new NotFoundException('No such pursuit');
    // Mirror into the one ledger (issue #180). `pursuit.log` stays
    // authoritative and capped at 100; this row is the uncapped, addressable
    // copy. A reader takes ONE of the two, never both. The delta is carried in
    // the pursuit's OWN unit, which is why ProgressEvent stores a unit at all —
    // hours and minutes both live in that table and differ by 60.
    if (delta) {
      await this.ledger.mirror(userId, {
        at: next.log[next.log.length - 1]?.at ?? new Date().toISOString(),
        subject: { kind: 'pursuit', id },
        delta,
        unit: next.progress.unit,
        ...(req.note ? { note: req.note } : {}),
        source,
      });
    }
    // A correction re-opened a done pursuit → unset the stamp explicitly.
    if (pursuit.completedAt && !next.completedAt) {
      await this.pursuits.clearCompletion(userId, id);
      return this.library.withCover(userId, {
        ...updated,
        completedAt: undefined,
      });
    }
    return this.library.withCover(userId, updated);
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
    return this.library.withCovers(
      userId,
      await this.pursuits.listByUser(userId),
    );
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
    // kind/unit/total + credited watch progress derive in @pendi/engine
    // (shared with on-device mode); the request supplies target date + goal.
    return this.create(userId, {
      ...pursuitInputFromMedia(media),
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
    // The candidate shaping (finite filter, sort, blurbs, amenity
    // cross-suggestions) is pure and lives in @pendi/engine, shared with
    // on-device mode; this service owns only the repo reads + HLTB heal above.
    // Suggestions deliberately carry RAW provider art (never a presigned
    // custom cover): a suggestion's imageUrl prefills CreatePursuitRequest
    // and persists on the new row, so it must be a durable url.
    return {
      aiAvailable,
      suggestions: buildSuggestions(
        tracked,
        pursuits,
        profile,
        classifyGameHeuristic,
      ),
    };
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
