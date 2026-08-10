/**
 * The exam meta-flow, framework-neutral — the create/update/confirm/remove
 * orchestration shared by BOTH doors (the hosted NestJS `ExamsService` and the
 * on-device local factory), so exam planning is never gated behind a server.
 *
 * An exam is never a hobby — it's an OBLIGATION pursuit (owed to self, parents,
 * career; Sheldon & Elliot 1999's self-concordance axis): picking one creates
 * the pursuit plus a standing practice block *pinned to the exam's typical
 * sitting time* (skill consolidation is time-of-day specific — train when
 * you'll have to perform; docs/research/skill-consolidation-…pdf). The block is
 * kind `work`, so prep minutes land in the obligated budget under the ceiling —
 * never disguised as leisure (Sonnentag & Fritz 2007). A reminder ahead of the
 * typical window asks to confirm the real slot; confirming re-pins practice.
 *
 * Everything here is deterministic (no AI keys, no I/O of its own): callers pass
 * a structural `ExamPlannerPorts` over their own repos + schedule helpers, and
 * the exam presets, so this stays free of any @pendi/presets import (avoiding a
 * cycle). Both callers get byte-identical behavior.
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

/** The slice of a goal/exam preset the planner reads — structural so callers
 *  can pass @pendi/presets' `GoalPreset[]` without the engine depending on it. */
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

/**
 * Everything the exam planner touches, over the caller's own repos + schedule
 * helpers. The hosted service builds this from its Nest repos + PlansService +
 * PursuitsService; the local factory builds it from @pendi/data repos + core.
 */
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

/** Class-window length in minutes (tolerates a window nudging past midnight),
 *  clamped to the same 15–480 band a practice session uses. */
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

/**
 * Next occurrence of one of `months` (1–12), as YYYY-MM-01.
 *
 * `nowIso` comes from `ports.now()`, never `new Date()`. The clock is a port on
 * this planner precisely so its output is a function of its inputs — reading
 * the wall clock here made "which November" depend on the day the code ran, so
 * a test could pass in August and fail in November while nothing about the
 * planner had changed.
 */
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

/** The exam's practice schedule, carried on the pursuit so the engine can
 *  place rotating self-study from the pursuit list alone (works server +
 *  on-device). Practice itself is NO LONGER a stored block — it's derived
 *  per-day by `placeExamPractice`, rotating across `windows` until confirmed. */
function examScheduleFrom(
  config: NonNullable<ExamPlan["config"]>,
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

/** Resolve the request into the plan's OWN config: the preset only seeds;
 *  every explicit field wins (catalog data goes stale — the user's word
 *  is the durable one). */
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
  // Windows precedence: explicit `windows` (the multi-window form) wins, then
  // a single slotStart/slotEnd (one-window / LLM path), then the preset's
  // typical sittings, then a sane default. Practice rotates across whatever
  // this resolves to until the slot is confirmed.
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

/** Build the exam planner over a set of structural ports + the exam presets.
 *  Returns the four operations the exam controller (server) and the local api
 *  (on-device) delegate to. */
export function createExamPlanner(
  ports: ExamPlannerPorts,
  presets: readonly ExamPreset[],
) {
  /**
   * Upsert (and optionally drop) an exam's STANDING blocks — practice and
   * coaching — onto the user's schedule. Critically it builds on the CURRENT
   * resolved blocks, never a fresh profile base: `resolveSchedule` picks the
   * newest same-priority version, so appending a from-scratch base would
   * silently shadow every *other* exam's standing blocks and wipe the user's
   * own schedule edits. Extending the resolved set keeps them all.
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
    // Preset or custom, one codepath: presets only SEED the plan's own
    // config; every explicit field — and every later edit — wins.
    const { label, config, typicalMonths, confirmLeadWeeks } = configFrom(
      req,
      presets,
    );
    const profile = await ports.profiles.get(userId);
    if (!profile) throw new Error("No profile yet");

    // 1. The OBLIGATION pursuit — an exam is owed (to self, parents,
    // career), never a hobby. Sessions accumulate; the exam date is the line.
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
          // The rotation schedule rides on the pursuit — the engine places
          // practice from it (server + on-device alike).
          exam: examSchedule,
        });

    // 2. Standing blocks: only fixed COACHING classes are stored (real anchors,
    // kind `work` — under the ceiling, never leisure). Self-study practice is
    // engine-DERIVED from pursuit.exam and rotates across the windows, so we
    // also strip any stale stored practice block from the old single-pin model.
    await persistStandingBlocks(
      userId,
      profile,
      config.coaching
        ? [coachingBlock(title, config.coaching, pursuit.id)]
        : [],
      [pursuitStudyUid(pursuit.id)],
    );

    // 3. The plan row — config travels WITH the plan so edits never need
    // the (possibly stale) preset again.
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

    // 4. The confirm-your-slot reminder, ahead of the (typical or known) window.
    await issueConfirmSlotNudge(userId, plan.id, title, {
      anchor: req.examDate ?? nextWindowStart(typicalMonths, ports.now()),
      confirmLeadWeeks,
    });
    return plan;
  }

  /**
   * The "admit cards should be out — confirm your slot" nudge.
   *
   * A function rather than two copies because {@link update} has to re-issue it:
   * a plan whose date is removed goes back to tentative, and a tentative plan
   * that cannot be told to confirm its slot is worse off than every other
   * tentative plan — it is the state the nudge exists FOR. Anchored on the known
   * date when there is one and the preset's typical sitting month otherwise;
   * with neither (a custom exam, no date) there is no honest instant to pick and
   * nothing is written, which is exactly what a freshly created custom plan gets.
   *
   * "Already past" is measured against `ports.now()`, not `Date.now()`. Both
   * anchors this planner can produce sit weeks before a sitting, so on the real
   * clock they lapse into the past as that sitting approaches and every nudge
   * collapses onto the same "a minute from now" — which is right for a user and
   * indistinguishable for a test, and it made two re-anchored nudges compare
   * equal for the six weeks before any given exam.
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

  /** Patch a plan — label, date, sitting window, cadence, length: all of it
   *  stays editable after creation; the practice block re-pins to match and
   *  the pursuit re-aims at the new date. */
  async function update(
    userId: string,
    planId: string,
    req: UpdateExamPlanRequest,
  ): Promise<ExamPlan> {
    const plans = await ports.examPlans.listByUser(userId);
    const plan = plans.find((p) => p.id === planId);
    if (!plan) throw new Error("No such exam plan");
    // `examDate: null` REMOVES the date; omitting leaves the stored one; a date
    // replaces it. The same three states `coaching` and `days` already had, and
    // for the same reason: `??` alone folds "I took the date off" into "I
    // didn't mention it", so a date typed by mistake came back every time the
    // dialog was reopened.
    const clearingDate = req.examDate === null;
    const examDate = clearingDate ? undefined : (req.examDate ?? plan.examDate);
    // A confirmation is a PAIR — this day, that slot — so removing the day
    // leaves no confirmation to keep. The plan returns to `tentative` and
    // practice goes back to rotating across its candidate windows, which is
    // exactly the state every plan starts in and the honest one for an exam
    // whose date nobody knows.
    const status = clearingDate ? "tentative" : plan.status;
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
    const config: NonNullable<ExamPlan["config"]> = {
      // Windows precedence mirrors create: explicit `windows` wins, then a
      // single slotStart/slotEnd, then the plan's existing slots.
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
        // Only coaching is stored. Always strip a stale stored practice block
        // (practice is engine-derived now); strip coaching too if it was dropped.
        const upserts: RecurringBlock[] = config.coaching
          ? [coachingBlock(title, config.coaching, plan.pursuitId)]
          : [];
        const removeUids: string[] = [pursuitStudyUid(plan.pursuitId)];
        if (!config.coaching)
          removeUids.push(pursuitCoachingUid(plan.pursuitId));
        await persistStandingBlocks(userId, profile, upserts, removeUids);
      }
      // Re-aim the rotation schedule (windows / cadence / length) and the
      // target date; a confirmed plan keeps its locked window. `status`, not
      // `plan.status`: a cleared date has just un-confirmed the plan, so the
      // locked window goes with it and practice rotates again.
      await ports.pursuits
        .update(userId, plan.pursuitId, {
          exam: examScheduleFrom(
            config,
            status === "confirmed" ? plan.slot : undefined,
          ),
          // `!== undefined` rather than truthiness: `null` is the clear, and
          // `UpdatePursuitRequest.targetDate` is nullable for the same reason
          // this field is — a countdown to a date nobody knows is a countdown
          // to nothing.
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
    // Every reminder a CONFIRMED plan carries was anchored to the date that has
    // just been removed — including the eve-of-exam note, which would otherwise
    // arrive announcing that a sitting with no date is tomorrow. A tentative
    // plan's "admit cards should be out, confirm your slot" note keeps standing:
    // without a date it is more true, not less.
    //
    // But the sweep is indiscriminate — `confirm` never removed the slot nudge,
    // so it takes that one too. Re-issue it, or a formerly-confirmed plan lands
    // in tentative as the ONLY tentative plan with nothing left to ask it to
    // confirm a slot, which is precisely the nudge its new state exists for.
    // Re-anchored on the preset's typical month, exactly as a plan created
    // without a date is.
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
    // The plan's OWN slots (preset only ever seeded them).
    const slots = plan.config?.slots ?? [];
    const slot = slots.find((s) => s.label === req.slotLabel) ?? slots[0];

    // Lock practice to the confirmed sitting time (rotation stops — the test
    // time is now known, so train it; synchrony effect), and aim the pursuit
    // at the real date.
    const profile = await ports.profiles.get(userId);
    if (slot && plan.pursuitId && plan.config) {
      // Coaching blocks (if any) ride along untouched; strip any stale stored
      // practice block (practice is engine-derived from the locked window).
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

    // A gentle eve-of-exam note — skipped when the eve has already passed,
    // measured against `ports.now()` for the same reason the nudge above is:
    // this is the last wall-clock read in the planner, and it would have made
    // "does confirming write an eve note?" an answer that changes by itself on
    // the day before the exam in the fixture.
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

  /** Tear an exam down completely: strip its standing blocks (practice +
   *  coaching) from the schedule, delete the obligation pursuit it created,
   *  and clear its reminders. Without this an exam couldn't be removed —
   *  and deleting only the pursuit left the practice block orphaned on the
   *  timeline forever. */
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
