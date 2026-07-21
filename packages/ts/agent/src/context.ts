/**
 * The volatile context block — JSON ground truth (date/time, profile, today's
 * plan, releases, backlog, todos, pursuits, quotas) that sits AFTER the cached
 * persona breakpoint and is rebuilt every turn. Pure over a `ToolCtx`: it only
 * reads ports + engine helpers, so the server and the on-device client produce
 * an identical block from their own data.
 */
import type {
  Todo,
  TrackedMedia,
  MediaRelease,
  ProjectStep,
  Rhythm,
} from "@pendi/types";
import { essentialsToBreaks } from "@pendi/types";
import {
  today,
  addDays,
  computeBacklog,
  healthContextFor,
  hhmmOfMin,
  projectContextFor,
  pursuitContextFor,
  rhythmContextFor,
  sleepGuidance,
  weekdayOf,
} from "@pendi/engine";
import type { ClientClock, ToolCtx } from "./ports.js";

// The clock interface lives with the other ports; re-exported here so
// `import { ClientClock } from "@pendi/agent"` callers keep resolving.
export type { ClientClock } from "./ports.js";

/**
 * Build the per-turn context JSON. `ctx` carries the bound user, profile, and
 * (resolved) health; `clock` is the caller's wall clock when known.
 */
export async function buildContextBlock(
  ctx: ToolCtx,
  clock?: ClientClock,
  onboarding?: boolean,
): Promise<string> {
  const { userId, profile, health } = ctx;
  // The user's wall clock beats the server's (containers run UTC). Their
  // local DATE also keys "today" — at 00:30 IST the UTC date is yesterday.
  const date = clock?.localTime.slice(0, 10) ?? today();
  const nowIso = new Date().toISOString();
  const [
    plan,
    releases,
    todos,
    tracked,
    pastReleases,
    pursuits,
    rhythms,
    projects,
    projectSteps,
  ] = await Promise.all([
    ctx.plans
      .generateForDate(userId, date, { profile, health })
      .catch(() => null),
    ctx.releases.forUser(userId, date, addDays(date, 7)).catch(() => []),
    ctx.todos.listByUser(userId).catch((): Todo[] => []),
    ctx.trackedMedia.listByUser(userId).catch((): TrackedMedia[] => []),
    ctx.releases
      .forUser(
        userId,
        new Date(Date.now() - 30 * 86400000).toISOString(),
        nowIso,
      )
      .catch((): MediaRelease[] => []),
    ctx.pursuits.list(userId).catch(() => []),
    ctx.rhythms.listByUser(userId).catch((): Rhythm[] => []),
    ctx.projects.list(userId).catch(() => []),
    // Every step in one read, so `projectContextFor` can name what is NEXT.
    // Per-project `detail()` calls would be N round-trips that each recompute
    // a whole schedule; this is one query on both runtimes.
    ctx.projects.listSteps(userId).catch((): ProjectStep[] => []),
  ]);
  const backlog = computeBacklog(
    tracked,
    [...pastReleases, ...releases],
    nowIso,
  );
  return JSON.stringify({
    now: clock
      ? {
          date,
          time: clock.localTime.slice(11, 16),
          weekday: clock.weekday,
          timezone: clock.timezone,
        }
      : { date, note: "local time unknown — server date only" },
    today: date,
    // First-run setup surface: the user is filling their profile via chat, with
    // the manual form open beside you and updating live as you write. Open by
    // asking about the three things the form collects — their fixed COMMITMENTS
    // (work, school, standing classes), the PRACTICES they want to make time for
    // (upsert_practice writes profile.goals), and the AMENITIES they have (spaces,
    // gear). Build on their bio/self-description above; ask in one warm batched
    // message, then fill each via upsert_commitment / upsert_practice /
    // upsert_amenity. Keep it brief and encouraging; skip anything they don't have.
    onboarding: onboarding
      ? "The user is setting up Pendi for the first time. The UI has already greeted them and asked about their commitments, the practices they want to make time for, and the amenities they have — so DON'T re-introduce yourself. As they answer, fill each via upsert_commitment / upsert_practice / upsert_amenity, gently ask about whichever of the three they haven't covered, and skip anything they don't have. Keep it warm and brief."
      : undefined,
    // The user's standing confirmation preference (persona OVERRIDE bullet).
    // A per-message "just do it" / "ask me first" still wins over this default.
    confirmation: profile.assist?.autoConfirm
      ? "AUTO: the user prefers you act without asking — pass confirm:true on the first call for creates/updates. Removals and ambiguous targets still confirm."
      : "ASK: preview every change and wait for the user's yes before committing (confirm:true), unless they hand you an override this turn.",
    profile: {
      name: profile.name,
      age: profile.age,
      // Their own words about life right now — context, never judgment.
      bio: profile.bio ?? undefined,
      // Pendi's OWN evolving read of the user (see persona) — so you don't
      // re-ask what you already know. Distinct from bio (their words). Written
      // via update_understanding; shown here as the synthesis + tagged notes.
      understanding: profile.understanding
        ? {
            summary: profile.understanding.summary ?? undefined,
            notes: profile.understanding.notes?.map((n) =>
              n.category ? `${n.text} [${n.category}]` : n.text,
            ),
          }
        : undefined,
      // Social battery: which hours cost energy (see persona rules).
      personality: profile.personality ?? undefined,
      wake: profile.wake,
      sleep: profile.sleep,
      // The day's breaks — so you don't re-ask before offering set_break.
      // "auto" = the engine places it from their rhythm; a drink may carry mg
      // of caffeine, which the energy curve reads.
      breaks: essentialsToBreaks(profile.essentials).map((b) => ({
        label: b.label,
        kind: b.kind,
        when: b.skip ? "skipped" : (b.at ?? `auto · ${b.anchor}`),
        ...(b.caffeineMg ? { caffeineMg: b.caffeineMg } : {}),
      })),
      location: profile.location.label,
      amenities: profile.amenities.map((a) => ({
        label: a.label,
        tags: a.tags,
      })),
      // The user's practices, with the NUMBERS THEY CHOSE. A label and a
      // category alone forced anything that needed a length or a slot to be
      // invented — which is how a 45-minute piano practice came back as a
      // made-up half hour at a time nobody picked. Every field the engine uses
      // to place these is here, so nothing has to be guessed: durationMin is
      // how long it actually runs, preferredWindow is when it belongs,
      // cadencePerWeek/byDays is how often, commuteMin is travel reserved
      // either side. Placement itself is still the engine's job, not yours.
      goals: profile.goals.map((g) => ({
        label: g.label,
        category: g.category,
        durationMin: g.durationMin,
        preferredWindow: g.preferredWindow,
        cadencePerWeek: g.cadencePerWeek,
        ...(g.byDays?.length ? { byDays: g.byDays } : {}),
        ...(g.commuteMin ? { commuteMin: g.commuteMin } : {}),
        ...(g.appeal
          ? { appeal: g.appeal === "love" ? "loves it" : "not their thing" }
          : {}),
      })),
      // Ids ride along so a project can be PAIRED to a real commitment
      // (create_project / update_project `commitment`) without a same-turn
      // lookup; `type` is what the pairing's default timing keys off.
      commitments: profile.commitments.map((c) => ({
        id: c.id,
        type: c.type,
        label: c.label,
        when: `${c.days.join(",")} ${c.start}-${c.end}`,
        appeal: c.appeal
          ? c.appeal === "love"
            ? "loves it"
            : "not their thing"
          : undefined,
      })),
      // Attention style (docs/ATTENTION_STYLE.md): the dials gate machinery;
      // per-task appeal decides which blocks it touches. Set via
      // set_focus_style / set_task_appeal — only ever from their own words.
      focusStyle: profile.focusStyle ?? undefined,
    },
    // Real device data (sleep, naps, workouts, recovery) — the energy
    // curve behind todayPlan already accounts for it. `bedtime` is the
    // live recommendation at the user's clock (slides if they stay up).
    health: (() => {
      const hctx = healthContextFor(health);
      if (!hctx || !health || !clock || !profile) return hctx;
      try {
        // The client's wall clock, as an epoch the snapshot's tz maps back
        // to the same local minutes the engine reasons in.
        const nowMs =
          Date.parse(`${clock.localTime.replace(" ", "T")}:00.000Z`) -
          health.tzOffsetMin * 60_000;
        const g = sleepGuidance(health, profile, nowMs, plan?.weather?.sunrise);
        return {
          ...hctx,
          bedtime: {
            recommendedAt: hhmmOfMin(g.bedtimeMin),
            impliedWakeAt: hhmmOfMin(g.wakeMin),
            state: g.state,
            melatoninWindow: `${hhmmOfMin(g.melatonin.startMin)}–${hhmmOfMin(g.melatonin.endMin)}`,
            basis: g.basis,
          },
        };
      } catch {
        return hctx;
      }
    })(),
    todayPlan: plan
      ? {
          weather: plan.weather,
          conflictNotes: plan.conflictNotes,
          // How much of the day is spare, and how much of it is already project
          // work. Dropping these was costing a whole `get_day_plan` round-trip
          // before the model could answer "do I have room for an hour on this?"
          //
          // TWO FIELDS, not the whole `DayBalance`, and the narrowing is the
          // safety property rather than a size optimisation. `DayBalance` also
          // carries `leisureMin` and `practice[{label, minutes}]` — per-activity
          // counters over intrinsically enjoyable activity. Standing in the
          // model's context every turn, those are exactly the counter
          // docs/WELLBEING_EVIDENCE.md §4.1 forbids BY DEFAULT (Etkin 2016:
          // enjoyment and subjective wellbeing both fell from a visible counter
          // alone, and consent did not protect). Nothing in the persona stops
          // "you've only got 40 minutes of leisure today" or "you did 90
          // minutes of piano" once the numbers are in front of it, and a
          // comment cannot constrain a reader that never sees the comment.
          // `freeMin` and `projectMin` are neither: spare capacity and
          // obligated work, both work-register, neither a score.
          balance: plan.balance
            ? {
                freeMin: plan.balance.freeMin,
                ...(plan.balance.projectMin != null
                  ? { projectMin: plan.balance.projectMin }
                  : {}),
              }
            : undefined,
          blocks: plan.blocks.map((b) => ({
            uid: b.uid,
            title: b.title,
            start: b.start.slice(11, 16),
            end: b.end.slice(11, 16),
            kind: b.kind,
            recurring: b.recurring,
            // A reserved-but-waiting project session says what it waits on;
            // outcome shows done/skipped marks already recorded.
            ...(b.blockedBy ? { blockedBy: b.blockedBy } : {}),
            ...(b.outcome ? { outcome: b.outcome } : {}),
          })),
        }
      : null,
    upcomingReleases: releases.slice(0, 10),
    // Aired-but-unwatched per series; get_watch_backlog has the full detail.
    watchBacklog: backlog.slice(0, 6).map((b) => ({
      title: b.title,
      unwatchedCount: b.unwatched.length,
      episodes: b.unwatched.slice(0, 12),
      perEpisodeMin: b.perEpisodeMin,
      totalMin: b.totalMin,
    })),
    // Ids ride along so break_down_task / reminders can reference a real
    // todo without a same-conversation create.
    openTodos: todos
      .filter((t) => t.status === "open")
      .slice(0, 10)
      .map((t) => ({
        id: t.id,
        title: t.title,
        deadline: t.deadline,
        ...(t.priority != null ? { priority: t.priority } : {}),
      })),
    // Finite quests with goal distance + pace; list_pursuits has full ids.
    // Game pursuits carry their HLTB pace map (main/extras/100% hours) so
    // story positions can be converted into hours against the finish line.
    pursuits: pursuitContextFor(pursuits, date)?.map((entry) => {
      const media = tracked.find(
        (t) => t.id === pursuits.find((p) => p.id === entry.id)?.mediaId,
      );
      const hltb =
        media?.meta &&
        (media.meta.hltbMainHours != null ||
          media.meta.hltbMainExtraHours != null ||
          media.meta.hltbCompletionistHours != null)
          ? {
              mainH: media.meta.hltbMainHours ?? undefined,
              mainExtraH: media.meta.hltbMainExtraHours ?? undefined,
              completionistH: media.meta.hltbCompletionistHours ?? undefined,
            }
          : undefined;
      return hltb ? { ...entry, hltb } : entry;
    }),
    // Multi-step, deadline-driven work (docs/PROJECTS.md); list_projects has
    // full step-level ids. Health is the CCPM fever verdict, never a guilt cue.
    //
    // **The vitals come off the LIST ITEM, and only `nextStepTitle` comes from
    // the engine helper.** They are not interchangeable, and getting that
    // backwards is a lie rather than a gap: `list()` includes projects shared
    // WITH the person, whose steps live under their OWNER's user id, while
    // `listSteps()` is deliberately owner-scoped. Deriving vitals from the
    // steps we can see therefore reports a shared project as
    // `stepsTotal: 0, remainingMin: 0, health: "on-track"` — "all fine, nothing
    // left" about something that is behind with fifteen hours to go. The list
    // item resolves each shared project through its owner and is correct for
    // both cases, so it wins on every number.
    //
    // `nextStepTitle` is what the list item genuinely cannot carry, and it is
    // the whole reason the steps are fetched: it lets the model name what comes
    // next without a `list_projects` round-trip. Keeping the next step beside
    // its parent is also what issue #180 §5 asks for ("Keep the parent visible
    // next to the sub-goal"), on the reasoning in
    // docs/WELLBEING_EVIDENCE.md §0.0's corollary and §1 — a sub-task severed
    // from its purpose is the one that gets delayed forever. On a shared
    // project it is simply absent, which is honest: we cannot see those steps.
    projects: (() => {
      const active = projects.filter((li) => li.project.status === "active");
      if (!active.length) return undefined;
      const byProject: Record<string, ProjectStep[]> = {};
      for (const s of projectSteps) {
        (byProject[s.projectId] ??= []).push(s);
      }
      const nextStep = new Map(
        projectContextFor(
          active.map((li) => li.project),
          byProject,
          date,
          profile.commitments,
          profile,
        ).map((e) => [e.id, e.nextStepTitle]),
      );
      return active.slice(0, 8).map((li) => {
        const next = nextStep.get(li.project.id);
        return {
          id: li.project.id,
          title: li.project.title,
          targetDate: li.project.targetDate,
          health: li.health,
          stepsDone: li.stepsDone,
          stepsTotal: li.stepsTotal,
          remainingMin: li.remainingMin,
          projectedFinish: li.projectedFinish,
          ...(li.nextSession ? { nextSession: li.nextSession } : {}),
          ...(next ? { nextStepTitle: next } : {}),
        };
      });
    })(),
    // Things they like coming back to that have gone quiet (overdue = days past
    // their cadence). Surfaced so chat can gently mention one if it fits —
    // never as a chore list. track_rhythm records/refreshes these.
    staleRhythms: rhythmContextFor(rhythms, date) ?? undefined,
    quotas: (() => {
      const anchor = profile.quotas?.weekAnchor ?? "MO";
      const loggedToday = pursuits.some((p) =>
        p.log.some((e) => e.at.slice(0, 10) === date),
      );
      return {
        ...(profile.quotas ?? {
          note: "none set — defaults: sleep from age band, you-time 2–5h/cycle",
        }),
        today: plan?.quota ?? null,
        // The weekly review moment (fresh-start anchor): invite a one-line
        // progress check-in — telling someone is half the magic.
        reviewDue:
          weekdayOf(date) === anchor &&
          !loggedToday &&
          pursuits.some((p) => p.status === "active"),
      };
    })(),
  });
}
