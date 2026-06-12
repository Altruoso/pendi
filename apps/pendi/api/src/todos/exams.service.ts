import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { EXAM_PRESETS } from '@pendi/presets';
import { pursuitStudyUid, spreadDays } from '@pendi/engine';
import type {
  ConfirmExamPlanRequest,
  CreateExamPlanRequest,
  ExamPlan,
  UpdateExamPlanRequest,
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
    label: string,
    cfg: { durationMin: number; cadencePerWeek: number },
    pursuitId: string,
    startLocal: string,
  ): RecurringBlock {
    return {
      uid: pursuitStudyUid(pursuitId),
      title: `${label} practice`,
      kind: 'work',
      activityType: 'focus',
      rrule:
        spreadDays(cfg.cadencePerWeek).length >= 7
          ? 'FREQ=DAILY'
          : `FREQ=WEEKLY;BYDAY=${spreadDays(cfg.cadencePerWeek).join(',')}`,
      startLocal,
      durationMin: cfg.durationMin,
      goal: label,
      category: 'practice',
      energyRequirement: 0.7,
      value: 0.75,
      recommendation: `Practice at the sitting time — the brain performs best at the hour it trains.`,
      natures: ['obligation'],
    };
  }

  /** Resolve the request into the plan's OWN config: the preset only seeds;
   *  every explicit field wins (catalog data goes stale — the user's word
   *  is the durable one). */
  private configFrom(req: CreateExamPlanRequest): {
    label: string;
    config: NonNullable<ExamPlan['config']>;
    typicalMonths: number[];
    confirmLeadWeeks: number;
  } {
    const preset = req.examId
      ? EXAM_PRESETS.find((x) => x.id === req.examId)
      : undefined;
    if (req.examId && !preset?.exam) {
      throw new BadRequestException('Unknown exam preset');
    }
    const label = req.label ?? preset!.label;
    const slots =
      req.slotStart != null
        ? [
            {
              label: 'Your slot',
              start: req.slotStart,
              end: req.slotEnd ?? req.slotStart,
            },
          ]
        : (preset?.exam?.slots ?? [
            { label: 'Evening', start: '17:00', end: '19:00' },
          ]);
    return {
      label,
      config: {
        slots,
        durationMin: req.durationMin ?? preset?.durationMin ?? 60,
        cadencePerWeek: req.cadencePerWeek ?? preset?.cadencePerWeek ?? 4,
      },
      typicalMonths: preset?.exam?.typicalMonths ?? [],
      confirmLeadWeeks: preset?.exam?.confirmLeadWeeks ?? 6,
    };
  }

  async create(userId: string, req: CreateExamPlanRequest): Promise<ExamPlan> {
    // Preset or custom, one codepath: presets only SEED the plan's own
    // config; every explicit field — and every later edit — wins.
    const { label, config, typicalMonths, confirmLeadWeeks } =
      this.configFrom(req);
    const profile = await this.profiles.get(userId);
    if (!profile) throw new NotFoundException('No profile yet');

    // 1. The OBLIGATION pursuit — an exam is owed (to self, parents,
    // career), never a hobby. Sessions accumulate; the exam date is the line.
    const title = label.replace(/ prep$/i, '');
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
          minPerUnit: config.durationMin,
        },
        targetDate: req.examDate,
      }));

    // 2. The standing practice block, pinned (tentatively) to the first
    // sitting slot — kind `work`: prep lives in the obligated budget,
    // never disguised as leisure.
    const block = this.practiceBlock(
      label,
      config,
      pursuit.id,
      config.slots[0]?.start ?? '17:00',
    );
    const base = this.plans.baseVersion(profile);
    await this.schedules.append(userId, {
      ...base,
      blocks: [...base.blocks.filter((b) => b.uid !== block.uid), block],
    });

    // 3. The plan row — config travels WITH the plan so edits never need
    // the (possibly stale) preset again.
    const plan: ExamPlan = {
      id: randomUUID(),
      examId: req.examId ?? 'custom',
      label,
      status: 'tentative',
      examDate: req.examDate,
      pursuitId: pursuit.id,
      config,
      createdAt: new Date().toISOString(),
    };
    await this.examPlans.save(userId, plan);

    // 4. The confirm-your-slot reminder, ahead of the (typical or known) window.
    const anchor = req.examDate ?? nextWindowStart(typicalMonths);
    if (anchor) {
      const due = new Date(
        Date.parse(`${anchor}T09:00:00Z`) - confirmLeadWeeks * 7 * 86400000,
      );
      await this.reminders.createFor(userId, {
        message: `${title}: admit cards should be out — confirm your slot & venue so practice can lock onto the real sitting time.`,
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

  /** Patch a plan — label, date, sitting window, cadence, length: all of it
   *  stays editable after creation; the practice block re-pins to match and
   *  the pursuit re-aims at the new date. */
  async update(
    userId: string,
    planId: string,
    req: UpdateExamPlanRequest,
  ): Promise<ExamPlan> {
    const plans = await this.examPlans.listByUser(userId);
    const plan = plans.find((p) => p.id === planId);
    if (!plan) throw new NotFoundException('No such exam plan');
    const config: NonNullable<ExamPlan['config']> = {
      slots:
        req.slotStart != null
          ? [
              {
                label: 'Your slot',
                start: req.slotStart,
                end: req.slotEnd ?? req.slotStart,
              },
            ]
          : (plan.config?.slots ?? [
              { label: 'Evening', start: '17:00', end: '19:00' },
            ]),
      durationMin: req.durationMin ?? plan.config?.durationMin ?? 60,
      cadencePerWeek: req.cadencePerWeek ?? plan.config?.cadencePerWeek ?? 4,
    };
    const label = req.label ?? plan.label;

    if (plan.pursuitId) {
      const profile = await this.profiles.get(userId);
      if (profile) {
        const block = this.practiceBlock(
          label.replace(/ prep$/i, ''),
          config,
          plan.pursuitId,
          config.slots[0].start,
        );
        const base = this.plans.baseVersion(profile);
        await this.schedules.append(userId, {
          ...base,
          blocks: [...base.blocks.filter((b) => b.uid !== block.uid), block],
        });
      }
      if (req.examDate) {
        await this.pursuits
          .update(userId, plan.pursuitId, { targetDate: req.examDate })
          .catch(() => undefined);
      }
    }

    const updated: ExamPlan = {
      ...plan,
      label,
      examDate: req.examDate ?? plan.examDate,
      config,
    };
    await this.examPlans.save(userId, updated);
    return updated;
  }

  async confirm(
    userId: string,
    planId: string,
    req: ConfirmExamPlanRequest,
  ): Promise<ExamPlan> {
    const plans = await this.examPlans.listByUser(userId);
    const plan = plans.find((p) => p.id === planId);
    if (!plan) throw new NotFoundException('No such exam plan');
    // The plan's OWN slots (preset only ever seeded them).
    const slots = plan.config?.slots ?? [];
    const slot = slots.find((s) => s.label === req.slotLabel) ?? slots[0];

    // Re-pin the standing practice block to the confirmed sitting time, and
    // aim the pursuit at the real exam date.
    const profile = await this.profiles.get(userId);
    if (profile && slot && plan.pursuitId && plan.config) {
      const base = this.plans.baseVersion(profile);
      const block = this.practiceBlock(
        plan.label.replace(/ prep$/i, ''),
        plan.config,
        plan.pursuitId,
        slot.start,
      );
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
        message: `${plan.label.replace(/ prep$/i, '')} is tomorrow${slot ? ` (${slot.label}, ${slot.start})` : ''}. Pack tonight, sleep well — trust the training.`,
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
