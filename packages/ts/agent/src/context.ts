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
          // Where the day's 24 hours actually go. Dropping this was costing a
          // whole get_day_plan round-trip before the model could answer "do I
          // have room for an hour on this?" — `freeMin` is the answer, and
          // `projectMin` is the "of which" slice already spoken for. Reported
          // as TRUTH, never as a score: these are minutes, not a rating, and
          // there is no target to fall short of (WELLBEING_EVIDENCE §4.4).
          balance: plan.balance,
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
    // Built by the ENGINE's `projectContextFor`, not by re-deriving the list
    // items here, because it already computes `nextStepTitle` — the one thing
    // that lets the model say what comes next without a list_projects
    // round-trip, and the thing WELLBEING_EVIDENCE §4.10 asks us to keep beside
    // the parent so a sub-task is never severed from its purpose. The list
    // items still carry the two forecast fields the engine entry has no room
    // for, so they are merged back on by id rather than lost.
    projects: (() => {
      const byProject: Record<string, ProjectStep[]> = {};
      for (const s of projectSteps) {
        (byProject[s.projectId] ??= []).push(s);
      }
      const entries = projectContextFor(
        projects.map((li) => li.project),
        byProject,
        date,
        profile.commitments,
        profile,
      );
      if (!entries.length) return undefined;
      const listed = new Map(projects.map((li) => [li.project.id, li]));
      return entries.map((e) => {
        const li = listed.get(e.id);
        return {
          ...e,
          ...(li?.projectedFinish
            ? { projectedFinish: li.projectedFinish }
            : {}),
          ...(li?.nextSession ? { nextSession: li.nextSession } : {}),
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
