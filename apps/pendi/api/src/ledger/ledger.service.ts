import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  type Achievement,
  type CreateAchievementRequest,
  type ProgressEvent,
  type ProgressSubject,
  type RecordProgressRequest,
  type UpdateAchievementRequest,
} from '@pendi/types';
import {
  AchievementRepository,
  ProgressEventRepository,
  ProjectRepository,
  ProjectStepRepository,
  PursuitRepository,
  TodoRepository,
} from '@pendi/data';

/**
 * The ledger (issue #180): what moved (`progress_event`) and what it produced
 * (`achievement`), over one `ProgressSubject` shape.
 *
 * **Provenance is stamped here, never accepted.** `RecordProgressRequest` and
 * `CreateAchievementRequest` both omit `source` on purpose. docs/GOALS.md
 * promises that auto-detected progress is OFFERED and only recorded once the
 * person confirms, and `source` is the field that makes the promise auditable;
 * a caller able to post `source: "user"` turns the audit into a fiction. The
 * REST doors below therefore always stamp `user`, and the internal
 * {@link recordProgress} overload is the ONLY way `llm` or `media-sync` can
 * ever reach a row.
 *
 * **The ledger is a superset store, not a second source of truth.** Wave 0 kept
 * `Pursuit.log` and `Project.log` exactly as they were, and every write path
 * that maintains them mirrors into this table (best-effort, never blocking the
 * write it follows). A reader must therefore pick one — the ledger OR the
 * embedded log — and never sum both, or every minute counts twice.
 *
 * The superset claim is only worth anything if it is COMPLETE, so here is the
 * closed list of writers, all four of which mirror:
 *   1. `PursuitsService.logProgress` — the pursuit door and its chat tool.
 *   2. `ProjectsService.logStep` — the step door and its chat tool.
 *   3. `MediaController.mirrorToPursuit` — a watch mark crediting a linked
 *      pursuit. It writes `pursuit.log` directly rather than through (1), so it
 *      is the one that would otherwise make the ledger UNDER-report.
 *   4. `PursuitsService.create`'s endowed head start — a promoted pursuit whose
 *      log opens at six episodes must not have a ledger that opens at zero.
 * `ProgressRecorderService` adds no fifth writer: it delegates into (1) or (2)
 * precisely so it cannot.
 *
 * Adding a fifth place that writes an embedded log without mirroring is the way
 * this invariant breaks, and nothing in the type system will stop you.
 *
 * **What an achievement deliberately cannot record: how long it took.** Minute
 * deltas already live in `progress_event` against the same subject, so a stored
 * total here would be one `groupBy` from ranking subjects by hours spent —
 * the standing scoreboard docs/WELLBEING_EVIDENCE.md §4.4 forbids, built from
 * the metric §2 calls least informative.
 */
@Injectable()
export class LedgerService {
  constructor(
    private readonly achievements: AchievementRepository,
    private readonly progress: ProgressEventRepository,
    private readonly pursuits: PursuitRepository,
    private readonly projects: ProjectRepository,
    private readonly steps: ProjectStepRepository,
    private readonly todos: TodoRepository,
  ) {}

  // ── Achievements ───────────────────────────────────────────────────────────

  async listAchievements(
    userId: string,
    subjectId?: string,
  ): Promise<Achievement[]> {
    return subjectId
      ? this.achievements.listBySubject(userId, subjectId)
      : this.achievements.listByUser(userId);
  }

  async createAchievement(
    userId: string,
    req: CreateAchievementRequest,
  ): Promise<Achievement> {
    await this.assertSubject(userId, req.subject);
    return this.achievements.createFor(userId, {
      ...req,
      // Whose hand wrote it. Only `user` exists, which is the point — an
      // achievement Pendi awarded itself would be the tool taking credit for
      // the person's work. docs/WELLBEING_EVIDENCE.md §4.7 ("Praise, don't
      // score": positive verbal feedback RAISES intrinsic motivation d = +0.33,
      // a badge for the same act LOWERS it) and issue #180 §5, "Attribute
      // outcomes to the user, never to the app".
      source: 'user',
    });
  }

  async updateAchievement(
    userId: string,
    id: string,
    patch: UpdateAchievementRequest,
  ): Promise<Achievement> {
    const updated = await this.achievements.patch(userId, id, patch);
    if (!updated) throw new NotFoundException('No such achievement');
    return updated;
  }

  async removeAchievement(userId: string, id: string): Promise<void> {
    await this.achievements.remove(userId, id);
  }

  // ── Progress events ────────────────────────────────────────────────────────

  async listProgress(
    userId: string,
    opts: { subjectId?: string; from?: string; to?: string; limit?: number },
  ): Promise<ProgressEvent[]> {
    return opts.subjectId
      ? this.progress.listBySubject(userId, opts.subjectId, opts.limit)
      : this.progress.listByUser(
          userId,
          {
            ...(opts.from ? { from: opts.from } : {}),
            ...(opts.to ? { to: opts.to } : {}),
          },
          opts.limit,
        );
  }

  /**
   * Record that a piece of pending work moved. `source` is a parameter rather
   * than a request field precisely so the HTTP door cannot set it: the
   * controller never passes one, and the mirroring call sites pass the truth.
   */
  async recordProgress(
    userId: string,
    req: RecordProgressRequest,
    source: ProgressEvent['source'] = 'user',
  ): Promise<ProgressEvent> {
    await this.assertSubject(userId, req.subject);
    return this.progress.appendFor(userId, {
      ...req,
      // "I did this" with no timestamp means now.
      at: req.at ?? new Date().toISOString(),
      source,
    });
  }

  /**
   * Mirror a write that already happened elsewhere into the ledger. Swallows
   * everything: a ledger row is a record OF a change, never a precondition for
   * one, so a failure here must not roll back the minutes the person logged.
   */
  async mirror(
    userId: string,
    event: Omit<ProgressEvent, 'id'>,
  ): Promise<void> {
    try {
      await this.progress.appendFor(userId, event);
    } catch {
      /* best-effort — the authoritative write already landed */
    }
  }

  /**
   * Erase the ledger for a subject the person is deliberately deleting — a
   * whole project, a pursuit. Both tables go, because deleting the parent is an
   * explicit erase and the product already offers a lossless alternative:
   * `shelved` / "I'm letting this go" cascades nothing
   * (docs/WELLBEING_EVIDENCE.md §4.5).
   *
   * NOT for removing a child of something still alive — see
   * {@link releaseSubject}.
   */
  async removeForSubject(userId: string, subjectId: string): Promise<void> {
    await Promise.all([
      this.achievements.removeBySubject(userId, subjectId),
      this.progress.removeBySubject(userId, subjectId),
    ]);
  }

  /**
   * Detach a subject whose PARENT is carrying on — a step tidied off a live
   * project. Progress events go (a delta with no subject means nothing);
   * achievements are re-homed onto the parent, never erased.
   *
   * The asymmetry is the point. Deleting a step is a routine edit, not a death,
   * and an achievement is the one row here that records what the person MADE:
   * it carries `title`, `completedAt` and `note`, and reads perfectly with no
   * parent at all. Silently destroying deliverables as a side effect of
   * housekeeping is the opposite of "attribute outcomes to the user"
   * (issue #180 §5).
   */
  async releaseSubject(
    userId: string,
    subjectId: string,
    reparentTo: ProgressSubject,
  ): Promise<void> {
    await this.achievements.repointSubject(userId, subjectId, reparentTo);
    await this.progress.removeBySubject(userId, subjectId);
  }

  // ── Referential checks ─────────────────────────────────────────────────────

  /** A ledger row against something the person does not own is either a bug or
   *  a probe; either way it never persists. */
  private async assertSubject(
    userId: string,
    subject: ProgressSubject,
  ): Promise<void> {
    const exists = await this.subjectExists(userId, subject);
    if (!exists) {
      // Almost always a stale client, so it reads as one rather than as an
      // accusation.
      throw new BadRequestException(
        "We couldn't find that. It may have been deleted somewhere else, so try reloading.",
      );
    }
  }

  private async subjectExists(
    userId: string,
    subject: ProgressSubject,
  ): Promise<boolean> {
    switch (subject.kind) {
      case 'pursuit':
        return !!(await this.pursuits.get(userId, subject.id));
      case 'project':
        return !!(await this.projects.get(userId, subject.id));
      case 'project-step':
        return !!(await this.steps.get(userId, subject.id));
      case 'todo': {
        const todos = await this.todos.listByUser(userId).catch(() => []);
        return todos.some((t) => t.id === subject.id);
      }
    }
  }
}
