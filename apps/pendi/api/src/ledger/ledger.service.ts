import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  type ProgressEvent,
  type ProgressSubject,
  type RecordProgressRequest,
} from '@pendi/types';
import {
  ProgressEventRepository,
  ProjectRepository,
  ProjectStepRepository,
  PursuitRepository,
  TodoRepository,
} from '@pendi/data';

/**
 * The ledger (#180): what moved, over one `ProgressSubject` shape. Its rules —
 * the closed list of writers that mirror into it, and that a reader takes the
 * ledger OR an embedded log and never sums both — are docs/GOALS.md § "One
 * ledger, and which store is authoritative".
 *
 * **Provenance is stamped, never accepted.** `RecordProgressRequest` omits
 * `source` on purpose: a caller able to post `source: 'user'` would turn the
 * promise that auto-detected progress is OFFERED rather than recorded into an
 * unauditable fiction.
 */
@Injectable()
export class LedgerService {
  constructor(
    private readonly progress: ProgressEventRepository,
    private readonly pursuits: PursuitRepository,
    private readonly projects: ProjectRepository,
    private readonly steps: ProjectStepRepository,
    private readonly todos: TodoRepository,
  ) {}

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

  /** `source` is a PARAMETER rather than a request field so that the HTTP door
   *  cannot set it: the controller never passes one, and only an internal call
   *  site can reach `llm` or `media-sync`. */
  async recordProgress(
    userId: string,
    req: RecordProgressRequest,
    source: ProgressEvent['source'] = 'user',
  ): Promise<ProgressEvent> {
    await this.assertSubject(userId, req.subject);
    return this.progress.appendFor(userId, {
      ...req,
      at: req.at ?? new Date().toISOString(),
      source,
    });
  }

  /** Swallows everything: a ledger row is a record OF a change and never a
   *  precondition for one, so a failure here must not cost somebody the minutes
   *  they logged. */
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

  /** For a subject the person is deliberately DELETING. Erasing is safe here
   *  only because letting go has a lossless alternative that cascades nothing —
   *  `shelved` (docs/WELLBEING_EVIDENCE.md §4.5). */
  async removeForSubject(userId: string, subjectId: string): Promise<void> {
    await this.progress.removeBySubject(userId, subjectId);
  }

  /** For a subject whose PARENT is carrying on — a step tidied off a live
   *  project. Identical to {@link removeForSubject} today; kept apart because
   *  the callers mean different things and only one of them is a death. */
  async releaseSubject(
    userId: string,
    subjectId: string,
    _reparentTo: ProgressSubject,
  ): Promise<void> {
    await this.progress.removeBySubject(userId, subjectId);
  }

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
