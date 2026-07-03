import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { EXAM_PRESETS } from '@pendi/presets';
import {
  createExamPlanner,
  type ExamPlanner,
  type ExamPlannerPorts,
} from '@pendi/engine';
import type {
  ConfirmExamPlanRequest,
  CreateExamPlanRequest,
  ExamPlan,
  UpdateExamPlanRequest,
} from '@pendi/types';
import { ProfileRepository } from '../profile/profile.repository';
import { ScheduleRepository } from '../plans/plans.repository';
import { ExamPlanRepository, ReminderRepository } from './todos.repository';
import { PlansService } from '../plans/plans.service';
import { PursuitsService } from '../pursuits/pursuits.service';

const today = (): string => new Date().toISOString().slice(0, 10);

/**
 * The exam meta-flow's Nest entry point. All the orchestration (create /
 * update / confirm / remove + the standing-block, pursuit and reminder logic)
 * lives framework-neutrally in `@pendi/engine`'s `createExamPlanner` so the
 * on-device local mode runs the exact same code (AI is a feature, never a
 * gate — exam planning is 100% deterministic and must work offline). This
 * service only wires the planner's structural ports to its Nest repos +
 * PlansService + PursuitsService and passes the exam presets.
 *
 * An exam is never a hobby — it's an OBLIGATION pursuit (owed to self, parents,
 * career; Sheldon & Elliot 1999's self-concordance axis): picking one creates
 * the pursuit plus a standing practice block *pinned to the exam's typical
 * sitting time* (skill consolidation is time-of-day specific — train when
 * you'll have to perform; docs/research/skill-consolidation-…pdf). The block is
 * kind `work`, so prep minutes land in the obligated budget under the ceiling —
 * never disguised as leisure (Sonnentag & Fritz 2007). A reminder ahead of the
 * typical window asks to confirm the real slot; confirming re-pins practice.
 */
@Injectable()
export class ExamsService {
  private readonly planner: ExamPlanner;

  constructor(
    private readonly profiles: ProfileRepository,
    private readonly schedules: ScheduleRepository,
    private readonly examPlans: ExamPlanRepository,
    private readonly reminders: ReminderRepository,
    private readonly plans: PlansService,
    private readonly pursuits: PursuitsService,
  ) {
    const ports: ExamPlannerPorts = {
      profiles: { get: (userId) => this.profiles.get(userId) },
      schedules: {
        append: (userId, version) => this.schedules.append(userId, version),
      },
      examPlans: {
        listByUser: (userId) => this.examPlans.listByUser(userId),
        save: (userId, plan) => this.examPlans.save(userId, plan),
        remove: (userId, id) => this.examPlans.remove(userId, id),
      },
      reminders: {
        createFor: (userId, r) => this.reminders.createFor(userId, r),
        removeByEntity: (userId, kind, id) =>
          this.reminders.removeByEntity(userId, kind, id),
      },
      pursuits: {
        list: (userId) => this.pursuits.list(userId),
        create: (userId, req) => this.pursuits.create(userId, req),
        update: (userId, id, patch) => this.pursuits.update(userId, id, patch),
        remove: (userId, id) => this.pursuits.remove(userId, id),
      },
      resolveBlocks: (userId, profile, date) =>
        this.plans.resolveBlocks(userId, profile, date),
      baseVersion: (profile) => this.plans.baseVersion(profile),
      now: () => new Date().toISOString(),
      today,
      uuid: randomUUID,
    };
    this.planner = createExamPlanner(ports, EXAM_PRESETS);
  }

  /** Preserve the exam controller's HTTP contract: the framework-neutral
   *  planner throws plain `Error`s, so re-map the known ones to the same Nest
   *  exceptions the service used to throw (404 / 400), leaving anything else
   *  as a 500 exactly as before. */
  private async mapErrors<T>(op: Promise<T>): Promise<T> {
    try {
      return await op;
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      if (msg === 'Unknown exam preset') throw new BadRequestException(msg);
      if (msg === 'No profile yet' || msg === 'No such exam plan') {
        throw new NotFoundException(msg);
      }
      throw e;
    }
  }

  create(userId: string, req: CreateExamPlanRequest): Promise<ExamPlan> {
    return this.mapErrors(this.planner.create(userId, req));
  }

  /** The plans as the Life page lists them (also the chat tools' id source). */
  list(userId: string): Promise<ExamPlan[]> {
    return this.examPlans.listByUser(userId);
  }

  update(
    userId: string,
    planId: string,
    req: UpdateExamPlanRequest,
  ): Promise<ExamPlan> {
    return this.mapErrors(this.planner.update(userId, planId, req));
  }

  confirm(
    userId: string,
    planId: string,
    req: ConfirmExamPlanRequest,
  ): Promise<ExamPlan> {
    return this.mapErrors(this.planner.confirm(userId, planId, req));
  }

  remove(userId: string, planId: string): Promise<void> {
    return this.mapErrors(this.planner.remove(userId, planId));
  }
}
