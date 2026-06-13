import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { EXAM_PRESETS } from '@pendi/presets';
import { pursuitCoachingUid, pursuitStudyUid } from '@pendi/engine';
import type {
  ConfirmExamPlanRequest,
  CreateExamPlanRequest,
  ExamCoaching,
  ExamPlan,
  ExamSlot,
  PursuitExam,
  UpdateExamPlanRequest,
  OnboardingProfile,
  Pursuit,
  RecurringBlock,
} from '@pendi/types';
import { ProfileRepository } from '../profile/profile.repository';
import { ScheduleRepository } from '../plans/plans.repository';
import { ExamPlanRepository, ReminderRepository } from './todos.repository';
import { PlansService } from '../plans/plans.service';
import { PursuitsService } from '../pursuits/pursuits.service';

const today = (): string => new Date().toISOString().slice(0, 10);

/** Class-window length in minutes (tolerates a window nudging past midnight),
 *  clamped to the same 15–480 band a practice session uses. */
function classDurationMin(start: string, end: string): number {
  const toMin = (t: string): number => {
    const [h, m] = t.split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
  };
  const s = toMin(start);
  let e = toMin(end);
  if (e <= s) e += 1440;
  return Math.min(480, Math.max(15, e - s));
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

  /** The exam's practice schedule, carried on the pursuit so the engine can
   *  place rotating self-study from the pursuit list alone (works server +
   *  on-device). Practice itself is NO LONGER a stored block — it's derived
   *  per-day by `placeExamPractice`, rotating across `windows` until confirmed. */
  private examScheduleFrom(
    config: NonNullable<ExamPlan['config']>,
    confirmed?: ExamSlot,
  ): PursuitExam {
    return {
      windows: config.slots,
      cadencePerWeek: config.cadencePerWeek,
      durationMin: config.durationMin,
      // Explicit training days (when the user picked them) gate placement in
      // the engine instead of the cadence spread.
      ...(config.days?.length ? { days: config.days } : {}),
      ...(confirmed ? { confirmed } : {}),
    };
  }

  /** A fixed coaching/tuition class as a standing obligation anchor — its set
   *  days and window, on the timeline like any commitment. Self-study (the
   *  practice block) flows around it. */
  private coachingBlock(
    label: string,
    coaching: ExamCoaching,
    pursuitId: string,
  ): RecurringBlock {
    return {
      uid: pursuitCoachingUid(pursuitId),
      title: `${label} coaching`,
      kind: 'work',
      activityType: 'focus',
      rrule:
        coaching.days.length >= 7
          ? 'FREQ=DAILY'
          : `FREQ=WEEKLY;BYDAY=${[...coaching.days].join(',')}`,
      startLocal: coaching.start,
      durationMin: classDurationMin(coaching.start, coaching.end),
      goal: label,
      category: 'practice',
      energyRequirement: 0.6,
      value: 0.7,
      recommendation: `${label} coaching — a fixed class. Treat it as the anchor; self-study fills the gaps around it.`,
      natures: ['obligation'],
    };
  }

  /**
   * Upsert (and optionally drop) an exam's STANDING blocks — practice and
   * coaching — onto the user's schedule. Critically it builds on the CURRENT
   * resolved blocks, never a fresh profile base: `resolveSchedule` picks the
   * newest same-priority version, so appending a from-scratch base would
   * silently shadow every *other* exam's standing blocks and wipe the user's
   * own schedule edits. Extending the resolved set keeps them all.
   */
  private async persistStandingBlocks(
    userId: string,
    profile: OnboardingProfile,
    upserts: RecurringBlock[],
    removeUids: readonly string[] = [],
  ): Promise<void> {
    const current = await this.plans.resolveBlocks(userId, profile, today());
    const drop = new Set<string>([...upserts.map((b) => b.uid), ...removeUids]);
    const blocks = [...current.filter((b) => !drop.has(b.uid)), ...upserts];
    await this.schedules.append(userId, {
      ...this.plans.baseVersion(profile),
      blocks,
    });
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
    // Windows precedence: explicit `windows` (the multi-window form) wins, then
    // a single slotStart/slotEnd (one-window / LLM path), then the preset's
    // typical sittings, then a sane default. Practice rotates across whatever
    // this resolves to until the slot is confirmed.
    const slots: ExamSlot[] = req.windows?.length
      ? req.windows
      : req.slotStart != null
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
        // Explicit training days are the user's choice — never seeded from a
        // preset; absent ⇒ the engine spreads by cadence.
        days: req.days,
        // Coaching is the user's own circumstance — never seeded from a preset.
        coaching: req.coaching ?? undefined,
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
    const examSchedule = this.examScheduleFrom(config);
    const pursuit = existing
      ? await this.pursuits.update(userId, existing.id, {
          exam: examSchedule,
          targetDate: req.examDate ?? existing.targetDate,
        })
      : await this.pursuits.create(userId, {
          title,
          kind: 'milestone',
          nature: ['obligation'],
          progress: {
            unit: 'sessions',
            current: 0,
            minPerUnit: config.durationMin,
          },
          targetDate: req.examDate,
          // The rotation schedule rides on the pursuit — the engine places
          // practice from it (server + on-device alike).
          exam: examSchedule,
        });

    // 2. Standing blocks: only fixed COACHING classes are stored (real anchors,
    // kind `work` — under the ceiling, never leisure). Self-study practice is
    // engine-DERIVED from pursuit.exam and rotates across the windows, so we
    // also strip any stale stored practice block from the old single-pin model.
    await this.persistStandingBlocks(
      userId,
      profile,
      config.coaching
        ? [this.coachingBlock(title, config.coaching, pursuit.id)]
        : [],
      [pursuitStudyUid(pursuit.id)],
    );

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
    // `coaching: null` drops it; omitting leaves the existing one; an object
    // replaces it.
    const coaching =
      req.coaching === null
        ? undefined
        : (req.coaching ?? plan.config?.coaching);
    // `days: null` clears explicit training days back to the cadence spread;
    // omitting leaves the existing set; an array replaces it.
    const days =
      req.days === null ? undefined : (req.days ?? plan.config?.days);
    const config: NonNullable<ExamPlan['config']> = {
      // Windows precedence mirrors create: explicit `windows` wins, then a
      // single slotStart/slotEnd, then the plan's existing slots.
      slots: req.windows?.length
        ? req.windows
        : req.slotStart != null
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
      days,
      coaching,
    };
    const label = req.label ?? plan.label;

    if (plan.pursuitId) {
      const profile = await this.profiles.get(userId);
      if (profile) {
        const title = label.replace(/ prep$/i, '');
        // Only coaching is stored. Always strip a stale stored practice block
        // (practice is engine-derived now); strip coaching too if it was dropped.
        const upserts: RecurringBlock[] = config.coaching
          ? [this.coachingBlock(title, config.coaching, plan.pursuitId)]
          : [];
        const removeUids: string[] = [pursuitStudyUid(plan.pursuitId)];
        if (!config.coaching)
          removeUids.push(pursuitCoachingUid(plan.pursuitId));
        await this.persistStandingBlocks(userId, profile, upserts, removeUids);
      }
      // Re-aim the rotation schedule (windows / cadence / length) and the
      // target date; a confirmed plan keeps its locked window.
      await this.pursuits
        .update(userId, plan.pursuitId, {
          exam: this.examScheduleFrom(
            config,
            plan.status === 'confirmed' ? plan.slot : undefined,
          ),
          ...(req.examDate ? { targetDate: req.examDate } : {}),
        })
        .catch(() => undefined);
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

    // Lock practice to the confirmed sitting time (rotation stops — the test
    // time is now known, so train it; synchrony effect), and aim the pursuit
    // at the real date.
    const profile = await this.profiles.get(userId);
    if (slot && plan.pursuitId && plan.config) {
      // Coaching blocks (if any) ride along untouched; strip any stale stored
      // practice block (practice is engine-derived from the locked window).
      if (profile) {
        await this.persistStandingBlocks(
          userId,
          profile,
          [],
          [pursuitStudyUid(plan.pursuitId)],
        );
      }
      await this.pursuits
        .update(userId, plan.pursuitId, {
          exam: this.examScheduleFrom(plan.config, slot),
          targetDate: req.examDate,
        })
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

  /** Tear an exam down completely: strip its standing blocks (practice +
   *  coaching) from the schedule, delete the obligation pursuit it created,
   *  and clear its reminders. Without this an exam couldn't be removed —
   *  and deleting only the pursuit left the practice block orphaned on the
   *  timeline forever. */
  async remove(userId: string, planId: string): Promise<void> {
    const plans = await this.examPlans.listByUser(userId);
    const plan = plans.find((p) => p.id === planId);
    if (!plan) throw new NotFoundException('No such exam plan');

    if (plan.pursuitId) {
      const profile = await this.profiles.get(userId);
      if (profile) {
        await this.persistStandingBlocks(
          userId,
          profile,
          [],
          [pursuitStudyUid(plan.pursuitId), pursuitCoachingUid(plan.pursuitId)],
        );
      }
      await this.pursuits.remove(userId, plan.pursuitId).catch(() => undefined); // already gone — fine
    }
    await this.reminders
      .removeByEntity(userId, 'exam', planId)
      .catch(() => undefined);
    await this.examPlans.remove(userId, planId);
  }
}
