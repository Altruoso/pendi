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

/** The one mutation path for the Goals tab (docs/GOALS.md). The progress math
 *  itself is @pendi/engine's, so on-device mode behaves identically. */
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
    /** A pursuit is a ledger SUBJECT as well as a slice CONTAINER (#180), so
     *  deleting one has to take both with it. */
    private readonly ledger: LedgerService,
    private readonly timeSlices: TimeSlicesService,
  ) {}

  /** Backfills hours onto a game tracked without them, so its finish line and
   *  pace map light up. Best-effort: a miss leaves the game unsized. */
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
    // Stripped quietly rather than rejected: an eternal practice has no finish
    // line by definition, so this is a contradiction, not a mistake to lecture.
    if (req.kind === 'eternal') {
      progress = { ...progress, total: undefined };
      targetDate = undefined;
    }
    // Endowed progress (Kivetz 2006; Nunes & Drèze): a pursuit promoted from
    // tracked media never starts at zero when watch progress already exists.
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
    // An explicit log entry rather than a silent starting number, so the head
    // start can be corrected and audited like any other delta.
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
      nature: req.nature?.length ? req.nature : natureDefaultsForKind(req.kind),
      progress,
      mediaId: req.mediaId,
      imageUrl: req.imageUrl,
      targetDate,
      exam: req.exam,
      linkedGoalLabel: req.linkedGoalLabel,
      affordances: req.affordances,
      status: 'active',
      log: endowed ? [endowed] : [],
      createdAt: now,
    });
    // A real delta belongs in the ledger too (#180), or a promoted pursuit's
    // ledger opens at zero while its own log opens at six episodes.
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
    // off) and must survive to the merge, which stores it as the clear.
    const data: PursuitPatch = { ...patch };
    // Under a custom cover the wire `imageUrl` is a derived presigned url, so an
    // edit round-tripping the form would overwrite the stored provider art with
    // something that expires. Covers change through the cover endpoints only.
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
    await this.pursuits.remove(userId, id);
    // Best-effort by design: the pursuit is already gone, and failing here
    // would only leave the caller thinking it wasn't.
    await this.ledger.removeForSubject(userId, id).catch(() => undefined);
    await this.timeSlices.removeForContainer(userId, id).catch(() => undefined);
    await this.timeSlices.removeForTarget(userId, id).catch(() => undefined);
  }

  /** Empty for a standalone pursuit — the alternatives are the linked media
   *  provider's, and it has none. */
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
      // An explicit pick means "show THIS", so it unlinks any library cover
      // too — otherwise the write above hides behind it invisibly.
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

  /** Unlink only — the image stays in the user's library, and the pursuit falls
   *  back to any provider art. */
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

  /** Takes either a signed `delta` or an absolute `current`; clamping and
   *  completion belong to the engine. The act is the point (Harkin 2016). */
  async logProgress(
    userId: string,
    id: string,
    req: LogPursuitProgressRequest,
    source: PursuitLogEntry['source'] = 'user',
  ): Promise<Pursuit> {
    let pursuit = await this.pursuits.get(userId, id);
    if (!pursuit) throw new NotFoundException('No such pursuit');
    // The finish line can move in the same breath ("going for 100% — 181h"), so
    // re-aim before applying the log or the clamp uses the old line.
    if (req.total != null && req.total !== pursuit.progress.total) {
      pursuit = {
        ...pursuit,
        progress: { ...pursuit.progress, total: req.total },
      };
    }
    // Only read when the request re-aims nothing: a stored total mirroring an
    // open run's listed count is machine-aimed and must not complete at the
    // cour, but a total the user just set outranks the heuristic.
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
    // The uncapped copy of a log `pursuit.log` caps at 100 (#180); a reader
    // takes ONE of the two, never both. The delta rides in the pursuit's OWN
    // unit — hours and minutes share that table and differ by 60.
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
    // A correction re-opened a done pursuit; the patch above cannot unset a
    // field, so the stamp needs clearing explicitly.
    if (pursuit.completedAt && !next.completedAt) {
      await this.pursuits.clearCompletion(userId, id);
      return this.library.withCover(userId, {
        ...updated,
        completedAt: undefined,
      });
    }
    return this.library.withCover(userId, updated);
  }

  /** Unknown and foreign ids are ignored rather than rejected: a card deleted
   *  mid-drag must not fail the drop. */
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

  /** Idempotent per media item: a second promote returns the first pursuit. */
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
      ...pursuitInputFromMedia(media),
      targetDate: req.targetDate,
      linkedGoalLabel: req.linkedGoalLabel,
    });
  }

  /** Fully deterministic: `aiAvailable` is REPORTED, never consulted, so an
   *  unkeyed deployment gets the same candidates without the polish. */
  async suggestions(
    userId: string,
    aiAvailable: boolean,
  ): Promise<PursuitSuggestionsResponse> {
    const [trackedRaw, pursuits, profile] = await Promise.all([
      this.trackedMedia.listByUser(userId).catch(() => [] as TrackedMedia[]),
      this.pursuits.listByUser(userId),
      this.profiles.get(userId),
    ]);
    // Capped per visit: the rest catch up on the next one.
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
    // Suggestions carry RAW provider art and never a presigned custom cover: a
    // suggestion's `imageUrl` prefills `CreatePursuitRequest` and persists on
    // the new row, so it has to be a durable url.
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

  /** A temporary higher-priority ranged version reserving time for a
   *  near-complete pursuit — the goal gradient, argued in docs/GOALS.md.
   *  User-initiated only. */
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
    // The version's own bounds have to honour the engine's range cap, or a
    // push whose blocks stop after a week stays effective for a month.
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

  /** Versions are append-only, so cancelling is itself an append: whatever
   *  would have been effective without any push, over its remaining days. */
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
    if (active.length === 0) return;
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
