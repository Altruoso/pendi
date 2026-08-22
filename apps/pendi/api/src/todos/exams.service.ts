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
 * The exam meta-flow's Nest entry point: it wires `createExamPlanner`'s
 * structural ports to this app's repositories and passes the presets. All the
 * orchestration lives framework-neutrally in `@pendi/engine` so on-device local
 * mode runs the same code — exam planning is deterministic and must work
 * offline. The design is docs/GOALS.md.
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

  /** The framework-neutral planner throws plain `Error`s, so the known ones are
   *  re-mapped to the status the route owes its caller. Anything else stays a
   *  500. */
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
