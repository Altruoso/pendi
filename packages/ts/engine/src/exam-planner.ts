/**
 * The exam meta-flow, framework-neutral — the create/update/confirm/remove
 * orchestration shared by BOTH doors (the hosted NestJS `ExamsService` and the
 * on-device local factory), so exam planning is never gated behind a server.
 * docs/GOALS.md ("Exams are pursuits, never hobbies") owns the model.
 *
 * Deterministic, with no I/O of its own: callers pass a structural
 * `ExamPlannerPorts` over their own repos plus the exam presets, which is what
 * keeps this free of any `@pendi/presets` import and out of a cycle.
 */
import type {
  ConfirmExamPlanRequest,
  CreateExamPlanRequest,
  CreatePursuitRequest,
  ExamCoaching,
  ExamPlan,
  ExamSlot,
  OnboardingProfile,
  Pursuit,
  PursuitExam,
  RecurringBlock,
  Reminder,
  ScheduleVersion,
  UpdateExamPlanRequest,
  UpdatePursuitRequest,
} from "@pendi/types";
import { pursuitCoachingUid, pursuitStudyUid } from "./pursuits.js";
import { rruleFor } from "./time.js";

/** The slice of a goal/exam preset the planner reads — structural, so a caller
 *  can pass `@pendi/presets`' `GoalPreset[]` without the engine importing it. */
export interface ExamPreset {
  id: string;
  label: string;
  durationMin: number;
  cadencePerWeek: number;
  exam?: {
    typicalMonths: number[];
    slots: ExamSlot[];
    confirmLeadWeeks: number;
  };
}

/** Everything the exam planner touches, over the caller's own repos and
 *  schedule helpers. */
export interface ExamPlannerPorts {
  profiles: { get(userId: string): Promise<OnboardingProfile | null> };
  schedules: {
    append(userId: string, version: ScheduleVersion): Promise<unknown>;
  };
  examPlans: {
    listByUser(userId: string): Promise<ExamPlan[]>;
    save(userId: string, plan: ExamPlan): Promise<unknown>;
    remove(userId: string, id: string): Promise<unknown>;
  };
  reminders: {
    createFor(userId: string, r: Omit<Reminder, "id">): Promise<unknown>;
    removeByEntity(
      userId: string,
      kind: NonNullable<Reminder["entityRef"]>["kind"],
      id: string,
    ): Promise<unknown>;
  };
  pursuits: {
    list(userId: string): Promise<Pursuit[]>;
    create(userId: string, req: CreatePursuitRequest): Promise<Pursuit>;
    update(
      userId: string,
      id: string,
      patch: UpdatePursuitRequest,
    ): Promise<Pursuit>;
    remove(userId: string, id: string): Promise<unknown>;
  };
  resolveBlocks(
    userId: string,
    profile: OnboardingProfile,
    date: string,
  ): Promise<RecurringBlock[]>;
  baseVersion(profile: OnboardingProfile): ScheduleVersion;
  now(): string;
  today(): string;
  uuid(): string;
}

/** Class-window length in minutes, unwrapping a window that runs past midnight
 *  and clamped to the 15–480 band a practice session uses. */
function classDurationMin(start: string, end: string): number {
  const toMin = (t: string): number => {
    const [h, m] = t.split(":").map(Number);
    return (h || 0) * 60 + (m || 0);
  };
  const s = toMin(start);
  let e = toMin(end);
  if (e <= s) e += 1440;
  return Math.min(480, Math.max(15, e - s));
}

/** Next occurrence of one of `months` (1–12), as YYYY-MM-01. **`nowIso` must be
 *  `ports.now()`, never `new Date()`** — the clock is a port so that "which
 *  November" is a function of this planner's inputs. */
function nextWindowStart(months: number[], nowIso: string): string | null {
  if (!months.length) return null;
  const now = new Date(nowIso);
  for (let add = 0; add < 18; add++) {
    const d = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + add, 1),
    );
    if (months.includes(d.getUTCMonth() + 1))
      return d.toISOString().slice(0, 10);
  }
  return null;
}

/** The exam's practice schedule, carried on the pursuit so the engine can place
 *  rotating self-study from the pursuit list alone. Practice is not a stored
 *  block: `placeExamPractice` derives it per day, rotating across `windows`
 *  until a slot is confirmed. */
function examScheduleFrom(
  config: NonNullable<ExamPlan["config"]>,
  confirmed?: ExamSlot,
): PursuitExam {
  return {
    windows: config.slots,
    cadencePerWeek: config.cadencePerWeek,
    durationMin: config.durationMin,
    // Absent `days` ⇒ the engine spreads by cadence instead.
    ...(config.days?.length ? { days: config.days } : {}),
    ...(confirmed ? { confirmed } : {}),
  };
}

/** A fixed coaching/tuition class as a standing obligation anchor; self-study
 *  flows around it. */
function coachingBlock(
  label: string,
  coaching: ExamCoaching,
  pursuitId: string,
): RecurringBlock {
  return {
    uid: pursuitCoachingUid(pursuitId),
    title: `${label} coaching`,
    kind: "work",
    activityType: "focus",
    rrule: rruleFor([...coaching.days]),
    startLocal: coaching.start,
    durationMin: classDurationMin(coaching.start, coaching.end),
    goal: label,
    category: "practice",
    energyRequirement: 0.6,
    value: 0.7,
    recommendation: `${label} coaching — a fixed class. Treat it as the anchor; self-study fills the gaps around it.`,
    natures: ["obligation"],
  };
}

/** Resolve the request into the plan's OWN config. **The preset only ever
 *  seeds** — every explicit field wins, and catalogs go stale. */
function configFrom(
  req: CreateExamPlanRequest,
  presets: readonly ExamPreset[],
): {
  label: string;
  config: NonNullable<ExamPlan["config"]>;
  typicalMonths: number[];
  confirmLeadWeeks: number;
} {
  const preset = req.examId
    ? presets.find((x) => x.id === req.examId)
    : undefined;
  if (req.examId && !preset?.exam) {
    throw new Error("Unknown exam preset");
  }
  const label = req.label ?? preset!.label;
  // Windows precedence: explicit `windows` (the multi-window form), then a
  // single slotStart/slotEnd (one-window / LLM path), then the preset's
  // typical sittings, then a default.
  const slots: ExamSlot[] = req.windows?.length
    ? req.windows
    : req.slotStart != null
      ? [
          {
            label: "Your slot",
            start: req.slotStart,
            end: req.slotEnd ?? req.slotStart,
          },
        ]
      : (preset?.exam?.slots ?? [
          { label: "Evening", start: "17:00", end: "19:00" },
        ]);
  return {
    label,
    config: {
      slots,
      durationMin: req.durationMin ?? preset?.durationMin ?? 60,
      cadencePerWeek: req.cadencePerWeek ?? preset?.cadencePerWeek ?? 4,
      // Training days and coaching are the user's own circumstance and are
      // never seeded from a preset.
      days: req.days,
      coaching: req.coaching ?? undefined,
    },
    typicalMonths: preset?.exam?.typicalMonths ?? [],
    confirmLeadWeeks: preset?.exam?.confirmLeadWeeks ?? 6,
  };
}

/** Build the exam planner over a set of structural ports and the exam presets. */
export function createExamPlanner(
  ports: ExamPlannerPorts,
  presets: readonly ExamPreset[],
) {
  /**
   * Upsert (and optionally drop) an exam's STANDING blocks on the user's
   * schedule. **It must extend the CURRENT resolved blocks, never a fresh
   * profile base:** `resolveSchedule` picks the newest same-priority version, so
   * appending a from-scratch base would shadow every OTHER exam's standing
   * blocks and the user's own schedule edits along with them.
   */
  async function persistStandingBlocks(
    userId: string,
    profile: OnboardingProfile,
    upserts: RecurringBlock[],
    removeUids: readonly string[] = [],
  ): Promise<void> {
    const current = await ports.resolveBlocks(userId, profile, ports.today());
    const drop = new Set<string>([...upserts.map((b) => b.uid), ...removeUids]);
    const blocks = [...current.filter((b) => !drop.has(b.uid)), ...upserts];
    await ports.schedules.append(userId, {
      ...ports.baseVersion(profile),
      blocks,
    });
  }

  async function create(
    userId: string,
    req: CreateExamPlanRequest,
  ): Promise<ExamPlan> {
    const { label, config, typicalMonths, confirmLeadWeeks } = configFrom(
      req,
      presets,
    );
    const profile = await ports.profiles.get(userId);
    if (!profile) throw new Error("No profile yet");

    const title = label.replace(/ prep$/i, "");
    const existing = (await ports.pursuits.list(userId)).find(
      (p: Pursuit) =>
        p.status === "active" &&
        p.title.toLowerCase().trim() === title.toLowerCase().trim(),
    );
    const examSchedule = examScheduleFrom(config);
    const pursuit = existing
      ? await ports.pursuits.update(userId, existing.id, {
          exam: examSchedule,
          targetDate: req.examDate ?? existing.targetDate,
        })
      : await ports.pursuits.create(userId, {
          title,
          kind: "milestone",
          nature: ["obligation"],
          progress: {
            unit: "sessions",
            current: 0,
            minPerUnit: config.durationMin,
          },
          targetDate: req.examDate,
          exam: examSchedule,
        });

    // Only fixed COACHING classes are stored; self-study is derived from
    // `pursuit.exam`, so any stored practice block is stale and goes.
    await persistStandingBlocks(
      userId,
      profile,
      config.coaching
        ? [coachingBlock(title, config.coaching, pursuit.id)]
        : [],
      [pursuitStudyUid(pursuit.id)],
    );

    // The config travels WITH the plan, so a later edit never needs the
    // (possibly stale) preset again.
    const plan: ExamPlan = {
      id: ports.uuid(),
      examId: req.examId ?? "custom",
      label,
      status: "tentative",
      examDate: req.examDate,
      pursuitId: pursuit.id,
      config,
      createdAt: ports.now(),
    };
    await ports.examPlans.save(userId, plan);

    await issueConfirmSlotNudge(userId, plan.id, title, {
      anchor: req.examDate ?? nextWindowStart(typicalMonths, ports.now()),
      confirmLeadWeeks,
    });
    return plan;
  }

  /**
   * The "admit cards should be out — confirm your slot" nudge. Anchored on the
   * known date, else the preset's typical sitting month; with **neither anchor
   * nothing is written**, because there is no honest instant to pick.
   */
  async function issueConfirmSlotNudge(
    userId: string,
    planId: string,
    title: string,
    opts: { anchor: string | null; confirmLeadWeeks: number },
  ): Promise<void> {
    if (!opts.anchor) return;
    const now = Date.parse(ports.now());
    const due = new Date(
      Date.parse(`${opts.anchor}T09:00:00Z`) -
        opts.confirmLeadWeeks * 7 * 86400000,
    );
    await ports.reminders.createFor(userId, {
      message: `${title}: admit cards should be out — confirm your slot & venue so practice can lock onto the real sitting time.`,
      dueAt: (due.getTime() > now ? due : new Date(now + 60_000)).toISOString(),
      email: true,
      status: "pending",
      entityRef: { kind: "exam", id: planId },
      createdAt: ports.now(),
    });
  }

  /** Patch a plan — label, date, sitting window, cadence and length all stay
   *  editable after creation, and the pursuit re-aims at the new date. */
  async function update(
    userId: string,
    planId: string,
    req: UpdateExamPlanRequest,
  ): Promise<ExamPlan> {
    const plans = await ports.examPlans.listByUser(userId);
    const plan = plans.find((p) => p.id === planId);
    if (!plan) throw new Error("No such exam plan");
    // Three wire states, shared by `examDate`, `coaching` and `days`: **null
    // CLEARS, absent leaves the stored value, a value replaces it.** `??` alone
    // folds "I took it off" into "I didn't mention it".
    const clearingDate = req.examDate === null;
    const examDate = clearingDate ? undefined : (req.examDate ?? plan.examDate);
    // A confirmation is a PAIR — this day, that slot — so dropping the day
    // leaves nothing to keep confirmed and practice rotates again.
    const status = clearingDate ? "tentative" : plan.status;
    const coaching =
      req.coaching === null
        ? undefined
        : (req.coaching ?? plan.config?.coaching);
    // Cleared `days` falls back to the cadence spread.
    const days =
      req.days === null ? undefined : (req.days ?? plan.config?.days);
    const config: NonNullable<ExamPlan["config"]> = {
      // Windows precedence mirrors create, ending at the plan's existing slots.
      slots: req.windows?.length
        ? req.windows
        : req.slotStart != null
          ? [
              {
                label: "Your slot",
                start: req.slotStart,
                end: req.slotEnd ?? req.slotStart,
              },
            ]
          : (plan.config?.slots ?? [
              { label: "Evening", start: "17:00", end: "19:00" },
            ]),
      durationMin: req.durationMin ?? plan.config?.durationMin ?? 60,
      cadencePerWeek: req.cadencePerWeek ?? plan.config?.cadencePerWeek ?? 4,
      days,
      coaching,
    };
    const label = req.label ?? plan.label;

    if (plan.pursuitId) {
      const profile = await ports.profiles.get(userId);
      if (profile) {
        const title = label.replace(/ prep$/i, "");
        const upserts: RecurringBlock[] = config.coaching
          ? [coachingBlock(title, config.coaching, plan.pursuitId)]
          : [];
        const removeUids: string[] = [pursuitStudyUid(plan.pursuitId)];
        if (!config.coaching)
          removeUids.push(pursuitCoachingUid(plan.pursuitId));
        await persistStandingBlocks(userId, profile, upserts, removeUids);
      }
      // `status`, not `plan.status`: a cleared date has just un-confirmed the
      // plan, so the locked window goes with it.
      await ports.pursuits
        .update(userId, plan.pursuitId, {
          exam: examScheduleFrom(
            config,
            status === "confirmed" ? plan.slot : undefined,
          ),
          // `!== undefined`, not truthiness: `null` is the clear, and
          // `UpdatePursuitRequest.targetDate` is nullable to receive it.
          ...(req.examDate !== undefined ? { targetDate: req.examDate } : {}),
        })
        .catch(() => undefined);
    }

    const updated: ExamPlan = { ...plan, label, status, config };
    if (examDate === undefined) delete updated.examDate;
    else updated.examDate = examDate;
    // The slot is the other half of the confirmation that just went.
    if (clearingDate) delete updated.slot;
    await ports.examPlans.save(userId, updated);
    // Every reminder a CONFIRMED plan carries was anchored to the date just
    // removed, the eve-of-exam note included — which would otherwise announce
    // that a sitting with no date is tomorrow. **The sweep is indiscriminate and
    // takes the slot nudge with it**, so re-issue that one, re-anchored on the
    // typical month exactly as a plan created without a date is.
    if (clearingDate && plan.status === "confirmed") {
      await ports.reminders.removeByEntity(userId, "exam", plan.id);
      const preset = presets.find((p) => p.id === plan.examId);
      await issueConfirmSlotNudge(
        userId,
        plan.id,
        label.replace(/ prep$/i, ""),
        {
          anchor: nextWindowStart(
            preset?.exam?.typicalMonths ?? [],
            ports.now(),
          ),
          confirmLeadWeeks: preset?.exam?.confirmLeadWeeks ?? 6,
        },
      );
    }
    return updated;
  }

  async function confirm(
    userId: string,
    planId: string,
    req: ConfirmExamPlanRequest,
  ): Promise<ExamPlan> {
    const plans = await ports.examPlans.listByUser(userId);
    const plan = plans.find((p) => p.id === planId);
    if (!plan) throw new Error("No such exam plan");
    const slots = plan.config?.slots ?? [];
    const slot = slots.find((s) => s.label === req.slotLabel) ?? slots[0];

    // Lock practice to the confirmed sitting time — the rotation stops, because
    // the hour to train is now known (docs/GOALS.md).
    const profile = await ports.profiles.get(userId);
    if (slot && plan.pursuitId && plan.config) {
      if (profile) {
        await persistStandingBlocks(
          userId,
          profile,
          [],
          [pursuitStudyUid(plan.pursuitId)],
        );
      }
      await ports.pursuits
        .update(userId, plan.pursuitId, {
          exam: examScheduleFrom(plan.config, slot),
          targetDate: req.examDate,
        })
        .catch(() => undefined); // pursuit may have been deleted — fine
    }

    const confirmed: ExamPlan = {
      ...plan,
      status: "confirmed",
      slot: slot ?? undefined,
      examDate: req.examDate,
    };
    await ports.examPlans.save(userId, confirmed);

    // A gentle eve-of-exam note, skipped when the eve has already passed.
    const dayBefore = new Date(
      Date.parse(`${req.examDate}T13:00:00Z`) - 86400000,
    );
    if (dayBefore.getTime() > Date.parse(ports.now())) {
      await ports.reminders.createFor(userId, {
        message: `${plan.label.replace(/ prep$/i, "")} is tomorrow${slot ? ` (${slot.label}, ${slot.start})` : ""}. Pack tonight, sleep well — trust the training.`,
        dueAt: dayBefore.toISOString(),
        email: true,
        status: "pending",
        entityRef: { kind: "exam", id: plan.id },
        createdAt: ports.now(),
      });
    }
    return confirmed;
  }

  /** Tear an exam down completely: its standing blocks, the obligation pursuit
   *  it created, and its reminders. Deleting only the pursuit would strand the
   *  standing blocks on the timeline. */
  async function remove(userId: string, planId: string): Promise<void> {
    const plans = await ports.examPlans.listByUser(userId);
    const plan = plans.find((p) => p.id === planId);
    if (!plan) throw new Error("No such exam plan");

    if (plan.pursuitId) {
      const profile = await ports.profiles.get(userId);
      if (profile) {
        await persistStandingBlocks(
          userId,
          profile,
          [],
          [pursuitStudyUid(plan.pursuitId), pursuitCoachingUid(plan.pursuitId)],
        );
      }
      await ports.pursuits
        .remove(userId, plan.pursuitId)
        .catch(() => undefined); // already gone — fine
    }
    await ports.reminders
      .removeByEntity(userId, "exam", planId)
      .catch(() => undefined);
    await ports.examPlans.remove(userId, planId);
  }

  return { create, update, confirm, remove };
}

export type ExamPlanner = ReturnType<typeof createExamPlanner>;
