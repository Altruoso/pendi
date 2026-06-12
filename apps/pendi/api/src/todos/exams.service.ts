import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { EXAM_PRESETS, type GoalPreset } from '@pendi/presets';
import type {
  ConfirmExamPlanRequest,
  CreateExamPlanRequest,
  ExamPlan,
  Goal,
  TimeWindow,
} from '@pendi/types';
import { ProfileRepository } from '../profile/profile.repository';
import { ScheduleRepository } from '../plans/plans.repository';
import { ExamPlanRepository, ReminderRepository } from './todos.repository';
import { PlansService } from '../plans/plans.service';

/** Map a sitting slot's start to the engine's window vocabulary. */
function windowOf(start: string): TimeWindow {
  const h = Number(start.slice(0, 2));
  if (h < 11) return 'morning';
  if (h < 14) return 'midday';
  if (h < 17) return 'afternoon';
  return 'evening';
}

/** Next occurrence of one of `months` (1–12), as YYYY-MM-01. */
function nextWindowStart(months: number[]): string | null {
  if (!months.length) return null;
  const now = new Date();
  for (let add = 0; add < 18; add++) {
    const d = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + add, 1),
    );
    if (months.includes(d.getUTCMonth() + 1))
      return d.toISOString().slice(0, 10);
  }
  return null;
}

/**
 * The exam meta-flow: picking an exam creates a practice goal *pinned to the
 * exam's typical sitting time* (skill consolidation is time-of-day specific —
 * train when you'll have to perform; docs/research/skill-consolidation-…pdf),
 * plus a reminder ahead of the typical window to confirm the real slot once
 * admit cards are out. Confirming re-pins practice to the actual slot.
 */
@Injectable()
export class ExamsService {
  constructor(
    private readonly profiles: ProfileRepository,
    private readonly schedules: ScheduleRepository,
    private readonly examPlans: ExamPlanRepository,
    private readonly reminders: ReminderRepository,
    private readonly plans: PlansService,
  ) {}

  private preset(examId: string): GoalPreset {
    const p = EXAM_PRESETS.find((x) => x.id === examId);
    if (!p?.exam) throw new BadRequestException('Unknown exam preset');
    return p;
  }

  async create(userId: string, req: CreateExamPlanRequest): Promise<ExamPlan> {
    const preset = this.preset(req.examId);
    const exam = preset.exam!;
    const profile = await this.profiles.get(userId);
    if (!profile) throw new NotFoundException('No profile yet');

    // 1. The practice goal, pinned (tentatively) to the first typical slot.
    const slot = exam.slots[0];
    const goal: Goal = {
      label: preset.label,
      category: preset.category,
      cadencePerWeek: preset.cadencePerWeek,
      durationMin: preset.durationMin,
      preferredWindow: slot ? windowOf(slot.start) : 'anytime',
      commuteMin: 0,
    };
    if (!profile.goals.some((g) => g.label === goal.label)) {
      await this.profiles.save(userId, {
        ...profile,
        goals: [...profile.goals, goal],
      });
      // New base schedule from today picks the goal up (same priority, newer
      // validFrom wins resolution); upcoming day edits stay intact.
      const updated = await this.profiles.get(userId);
      if (updated) {
        await this.schedules.append(userId, this.plans.baseVersion(updated));
      }
    }

    // 2. The plan row.
    const plan: ExamPlan = {
      id: randomUUID(),
      examId: preset.id,
      label: preset.label,
      status: 'tentative',
      examDate: req.examDate,
      createdAt: new Date().toISOString(),
    };
    await this.examPlans.save(userId, plan);

    // 3. The confirm-your-slot reminder, ahead of the (typical or known) window.
    const anchor = req.examDate ?? nextWindowStart(exam.typicalMonths);
    if (anchor) {
      const due = new Date(
        Date.parse(`${anchor}T09:00:00Z`) -
          exam.confirmLeadWeeks * 7 * 86400000,
      );
      await this.reminders.createFor(userId, {
        message: `${preset.label.replace(/ prep$/i, '')}: admit cards should be out — confirm your slot & venue so practice can lock onto the real sitting time.`,
        dueAt: (due.getTime() > Date.now()
          ? due
          : new Date(Date.now() + 60_000)
        ).toISOString(),
        email: true,
        status: 'pending',
        entityRef: { kind: 'exam', id: plan.id },
        createdAt: new Date().toISOString(),
      });
    }
    return plan;
  }

  async confirm(
    userId: string,
    planId: string,
    req: ConfirmExamPlanRequest,
  ): Promise<ExamPlan> {
    const plans = await this.examPlans.listByUser(userId);
    const plan = plans.find((p) => p.id === planId);
    if (!plan) throw new NotFoundException('No such exam plan');
    const preset = this.preset(plan.examId);
    const slot =
      preset.exam!.slots.find((s) => s.label === req.slotLabel) ??
      preset.exam!.slots[0];

    // Re-pin practice to the confirmed sitting time.
    const profile = await this.profiles.get(userId);
    if (profile && slot) {
      const goals = profile.goals.map((g) =>
        g.label === preset.label
          ? { ...g, preferredWindow: windowOf(slot.start) }
          : g,
      );
      await this.profiles.save(userId, { ...profile, goals });
      const updated = await this.profiles.get(userId);
      if (updated) {
        await this.schedules.append(userId, this.plans.baseVersion(updated));
      }
    }

    const confirmed: ExamPlan = {
      ...plan,
      status: 'confirmed',
      slot: slot ?? undefined,
      examDate: req.examDate,
    };
    await this.examPlans.save(userId, confirmed);

    // A gentle eve-of-exam note.
    const dayBefore = new Date(
      Date.parse(`${req.examDate}T13:00:00Z`) - 86400000,
    );
    if (dayBefore.getTime() > Date.now()) {
      await this.reminders.createFor(userId, {
        message: `${preset.label.replace(/ prep$/i, '')} is tomorrow${slot ? ` (${slot.label}, ${slot.start})` : ''}. Pack tonight, sleep well — trust the training.`,
        dueAt: dayBefore.toISOString(),
        email: true,
        status: 'pending',
        entityRef: { kind: 'exam', id: plan.id },
        createdAt: new Date().toISOString(),
      });
    }
    return confirmed;
  }
}
