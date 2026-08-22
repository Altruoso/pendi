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
 * The write half of `POST /ledger/progress`, which DELEGATES to whichever
 * service owns the subject's log rather than writing the ledger itself. One
 * write path per subject, so the two stores cannot disagree: every surface reads
 * the embedded log, and the ledger's rule is "read one store, never sum both",
 * so a row that only reached `progress_event` reads as zero minutes logged.
 *
 * A project-level NOTE and a TODO have no owning log, so for those the ledger IS
 * the record and they are appended here directly.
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
    // Stamped before the delegation, so the read-back below can tell the row
    // this call produced from one that was already there.
    const startedAt = new Date().toISOString();
    switch (req.subject.kind) {
      case 'pursuit': {
        const pursuit = await this.pursuits.get(userId, req.subject.id);
        if (!pursuit) throw new NotFoundException('No such pursuit');
        // The delta is credited in the PURSUIT's unit, so another unit
        // mis-credits silently — 30 "minutes" landing as 30 episodes. Refused
        // rather than converted, since `minPerUnit` is optional and a conversion
        // is not always possible.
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
      default:
        return this.ledger.recordProgress(userId, req);
    }
    const [latest] = await this.ledger.listProgress(userId, {
      subjectId: req.subject.id,
      limit: 1,
    });
    if (latest && latest.at >= startedAt) return latest;
    // Nothing to mirror (a zero delta), or a best-effort mirror that was
    // swallowed. The caller was promised a row either way, and the ledger is
    // append-only, so write the missing one rather than return a stale event.
    return this.ledger.recordProgress(userId, req);
  }
}
