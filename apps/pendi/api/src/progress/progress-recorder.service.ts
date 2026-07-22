import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { ProgressEvent, RecordProgressRequest } from '@pendi/types';
import { ProjectStepRepository, PursuitRepository } from '@pendi/data';
import { LedgerService } from '../ledger/ledger.service';
import { ProjectsService } from '../projects/projects.service';
import { PursuitsService } from '../pursuits/pursuits.service';

/**
 * The write half of `POST /ledger/progress`, and the reason it is not simply
 * `LedgerService.recordProgress`.
 *
 * **A recording that only lands in `progress_event` moves nothing the person
 * can see.** Goal distance, quotas, the finish push, the pace line and the day
 * plan all read `Pursuit.progress` / `Pursuit.log`; every project surface reads
 * `Project.log` and `ProjectStep.loggedMin`. And because the ledger's own rule
 * is "read one store, never sum both", a surface reading the embedded log would
 * not even see the row. Someone logs forty minutes and Pendi reports zero —
 * a silent failure of progress monitoring, which
 * docs/WELLBEING_EVIDENCE.md §4.8 calls "the strongest experimental finding in
 * the whole review" (d⁺ = 0.40 over 138 randomised experiments).
 *
 * So this door DELEGATES to whichever service owns the subject's log, and lets
 * that service's existing mirror write the ledger row. One write path per
 * subject, so the two stores cannot disagree.
 *
 * Two subject kinds have no owning log and the ledger genuinely IS their store:
 * a project-level note (project minutes have never moved `remainingMin` — only
 * steps carry effort) and a todo (which has no progress model at all). Those
 * are appended directly, which is not a gap but the accurate answer.
 *
 * It lives in its own module rather than on `LedgerService` because
 * `PursuitsService` and `ProjectsService` both import `LedgerModule` for their
 * mirrors, so injecting them back into it would make the graph mutual. This
 * sits one layer ABOVE all three instead, which keeps every edge one-way and
 * costs no `forwardRef`.
 */
@Injectable()
export class ProgressRecorderService {
  constructor(
    private readonly ledger: LedgerService,
    private readonly pursuitsSvc: PursuitsService,
    private readonly projectsSvc: ProjectsService,
    private readonly pursuits: PursuitRepository,
    private readonly steps: ProjectStepRepository,
  ) {}

  async record(
    userId: string,
    req: RecordProgressRequest,
  ): Promise<ProgressEvent> {
    // Stamped before the delegation so the read-back below can tell the row
    // this call produced from one that was already there.
    const startedAt = new Date().toISOString();
    switch (req.subject.kind) {
      case 'pursuit': {
        const pursuit = await this.pursuits.get(userId, req.subject.id);
        if (!pursuit) throw new NotFoundException('No such pursuit');
        // The delta is credited in the PURSUIT's unit, so a request counting
        // something else would silently mis-credit it — 30 "minutes" landing as
        // 30 episodes. Refuse rather than convert: `minPerUnit` is optional, so
        // a conversion is not always even possible.
        if (req.unit !== pursuit.progress.unit) {
          throw new BadRequestException(
            `That is counted in ${pursuit.progress.unit}, so send the amount in ${pursuit.progress.unit}.`,
          );
        }
        await this.pursuitsSvc.logProgress(
          userId,
          pursuit.id,
          { delta: req.delta, ...(req.note ? { note: req.note } : {}) },
          'user',
        );
        break;
      }
      case 'project-step': {
        const step = await this.steps.get(userId, req.subject.id);
        if (!step) throw new NotFoundException('No such step');
        if (req.unit !== 'minutes') {
          throw new BadRequestException(
            'Project work is counted in minutes, so send the amount in minutes.',
          );
        }
        await this.projectsSvc.logStep(
          userId,
          step.projectId,
          step.id,
          { deltaMin: req.delta, ...(req.note ? { note: req.note } : {}) },
          'user',
        );
        break;
      }
      // A project-level note and a todo have no owning log — nothing else
      // stores them, so the ledger is not a duplicate here, it is the record.
      default:
        return this.ledger.recordProgress(userId, req);
    }
    const [latest] = await this.ledger.listProgress(userId, {
      subjectId: req.subject.id,
      limit: 1,
    });
    if (latest && latest.at >= startedAt) return latest;
    // The owning service had nothing to mirror (a zero delta), or its
    // best-effort mirror was swallowed. Either way the caller was promised a
    // row, and the ledger is append-only — so write the one that is missing
    // rather than hand back a stale event or a lie.
    return this.ledger.recordProgress(userId, req);
  }
}
