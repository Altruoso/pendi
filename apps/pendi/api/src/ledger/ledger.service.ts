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
 * `Pursuit.log` and `Project.log` exactly as they were, and the write paths
 * that maintain them now MIRROR into this table (best-effort, never blocking
 * the write they follow). A reader must therefore pick one — the ledger OR the
 * embedded log — and never sum both, or every minute counts twice.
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
      // the person's work (docs/WELLBEING_EVIDENCE.md §4.9).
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

  /** Cascade the ledger when its subject is deleted. Both tables go together:
   *  achievements and progress hang off the same `subjectId`. */
  async removeForSubject(userId: string, subjectId: string): Promise<void> {
    await Promise.all([
      this.achievements.removeBySubject(userId, subjectId),
      this.progress.removeBySubject(userId, subjectId),
    ]);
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
      throw new BadRequestException(
        'That is not something of yours to record against.',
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
