import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { EXAM_PRESETS, type GoalPreset } from '@pendi/presets';
import { pursuitStudyUid, spreadDays } from '@pendi/engine';
import type {
  ConfirmExamPlanRequest,
  CreateExamPlanRequest,
  ExamPlan,
  Pursuit,
  RecurringBlock,
} from '@pendi/types';
import { ProfileRepository } from '../profile/profile.repository';
import { ScheduleRepository } from '../plans/plans.repository';
import { ExamPlanRepository, ReminderRepository } from './todos.repository';
import { PlansService } from '../plans/plans.service';
import { PursuitsService } from '../pursuits/pursuits.service';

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
 * The exam meta-flow. An exam is never a hobby — it's an OBLIGATION pursuit
 * (owed to self, parents, career; Sheldon & Elliot 1999's self-concordance
 * axis): picking one creates the pursuit plus a standing practice block
 * *pinned to the exam's typical sitting time* (skill consolidation is
 * time-of-day specific — train when you'll have to perform;
 * docs/research/skill-consolidation-…pdf). The block is kind `work`, so prep
 * minutes land in the obligated budget under the ceiling — never disguised
 * as leisure (Sonnentag & Fritz 2007). A reminder ahead of the typical
 * window asks to confirm the real slot; confirming re-pins practice.
 */
@Injectable()
export class ExamsService {
  constructor(
    private readonly profiles: ProfileRepository,
    private readonly schedules: ScheduleRepository,
    private readonly examPlans: ExamPlanRepository,
    private readonly reminders: ReminderRepository,
    private readonly plans: PlansService,
    private readonly pursuits: PursuitsService,
  ) {}

  /** The standing practice block, pinned to a sitting slot's start. */
  private practiceBlock(
    preset: GoalPreset,
    pursuitId: string,
    startLocal: string,
  ): RecurringBlock {
    return {
      uid: pursuitStudyUid(pursuitId),
      title: `${preset.label} practice`,
      kind: 'work',
      activityType: 'focus',
      rrule:
        spreadDays(preset.cadencePerWeek).length >= 7
          ? 'FREQ=DAILY'
          : `FREQ=WEEKLY;BYDAY=${spreadDays(preset.cadencePerWeek).join(',')}`,
      startLocal,
      durationMin: preset.durationMin,
      goal: preset.label,
      category: 'practice',
      energyRequirement: 0.7,
      value: 0.75,
      recommendation: `Practice at the sitting time — the brain performs best at the hour it trains.`,
    };
  }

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

    // 1. The OBLIGATION pursuit — an exam is owed (to self, parents,
    // career), never a hobby. Sessions accumulate; the exam date is the line.
    const title = preset.label.replace(/ prep$/i, '');
    const existing = (await this.pursuits.list(userId)).find(
      (p: Pursuit) =>
        p.status === 'active' &&
        p.title.toLowerCase().trim() === title.toLowerCase().trim(),
    );
    const pursuit =
      existing ??
      (await this.pursuits.create(userId, {
        title,
        kind: 'milestone',
        nature: ['obligation'],
        progress: {
          unit: 'sessions',
          current: 0,
          minPerUnit: preset.durationMin,
        },
        targetDate: req.examDate,
      }));

    // 2. The standing practice block, pinned (tentatively) to the first
    // typical sitting slot — kind `work`: prep lives in the obligated
    // budget, never disguised as leisure.
    const slot = exam.slots[0];
    const block = this.practiceBlock(
      preset,
      pursuit.id,
      slot?.start ?? '17:00',
    );
    const base = this.plans.baseVersion(profile);
    if (!base.blocks.some((b) => b.uid === block.uid)) {
      await this.schedules.append(userId, {
        ...base,
        blocks: [...base.blocks, block],
      });
    }

    // 3. The plan row.
    const plan: ExamPlan = {
      id: randomUUID(),
      examId: preset.id,
      label: preset.label,
      status: 'tentative',
      examDate: req.examDate,
      pursuitId: pursuit.id,
      createdAt: new Date().toISOString(),
    };
    await this.examPlans.save(userId, plan);

    // 4. The confirm-your-slot reminder, ahead of the (typical or known) window.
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

    // Re-pin the standing practice block to the confirmed sitting time, and
    // aim the pursuit at the real exam date.
    const profile = await this.profiles.get(userId);
    if (profile && slot && plan.pursuitId) {
      const base = this.plans.baseVersion(profile);
      const block = this.practiceBlock(preset, plan.pursuitId, slot.start);
      await this.schedules.append(userId, {
        ...base,
        blocks: [...base.blocks.filter((b) => b.uid !== block.uid), block],
      });
      await this.pursuits
        .update(userId, plan.pursuitId, { targetDate: req.examDate })
        .catch(() => undefined); // pursuit may have been deleted — fine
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
