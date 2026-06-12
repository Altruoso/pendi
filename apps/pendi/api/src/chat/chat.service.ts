import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';
import type { Response } from 'express';
import type {
  ChatToolUse,
  HealthSnapshot,
  MediaRelease,
  OnboardingProfile,
  Todo,
  TrackedMedia,
} from '@pendi/types';
import { ProfileRepository } from '../profile/profile.repository';
import { HealthSnapshotRepository } from '@pendi/data';
import { ChatMessageRepository } from './chat.repository';
import {
  MediaReleaseRepository,
  TrackedMediaRepository,
} from '../media/media.repository';
import { computeBacklog } from '../media/backlog';
import { OverrideRepository } from '../plans/plans.repository';
import { ReminderRepository, TodoRepository } from '../todos/todos.repository';
import { PlansService, addDays, today } from '../plans/plans.service';
import { WeatherService } from '../weather/weather.service';
import { ReleaseSyncService } from '../media/release-sync.service';
import { sleepGuidance, weekdayOf } from '@pendi/engine';
import { CHAT_TOOLS, ChatToolRunner } from './chat.tools';
import { healthContextFor, hhmmOfMin } from '../plans/health-context';
import { pursuitContextFor } from '../pursuits/pursuit-context';
import { PursuitsService } from '../pursuits/pursuits.service';
import { GameClassifierService } from '../pursuits/game-classifier.service';
import { ExamsService } from '../todos/exams.service';

const MAX_LOOPS = 8;
const HISTORY_LIMIT = 30;

/** The browser's wall clock, shipped with each turn. */
export interface ClientClock {
  localTime: string; // "YYYY-MM-DD HH:MM"
  weekday: string;
  timezone: string;
}

/** Stable persona — first system block, cacheable across every turn. */
const PERSONA =
  `You are Pendi, a warm, calm day-planning companion. The user talks to you to ` +
  `adjust their day when life happens — a class running late, rain ruining a run, ` +
  `a new episode dropping, an exam coming up.\n\n` +
  `Principles:\n` +
  `- The context ALWAYS includes the user's current date and local time. NEVER ask ` +
  `what time or day it is.\n` +
  `- "Right now" / "I'm heading out" / "starting X" means NOW: read the day, then add ` +
  `the block starting at the current time (snap to the nearest 15 min). What the user ` +
  `is ACTUALLY doing beats the old plan — it's fine for it to overlap or displace ` +
  `whatever was scheduled; move or trim the collision if that helps. Do NOT hunt for ` +
  `a polite empty slot later in the day.\n` +
  `- "While / during / over / alongside X" means SIMULTANEOUS: set the block's ` +
  `startLocal EQUAL to X's start time. Worked example: dinner is 20:00-20:45 and the ` +
  `user says "I'll watch the episode while eating dinner" → move_block the episode ` +
  `to startLocal "20:00" (X's START — not its end, not before it, not after it). ` +
  `Overlapping blocks are fully supported and render side-by-side. Placing the block ` +
  `adjacent to X (at X's end, or just before X) is WRONG — that is sequential, not ` +
  `simultaneous.\n` +
  `- The context block is ground truth for times and uids, refreshed every turn. ` +
  `Your OWN earlier messages can be stale or plain wrong — when they disagree with ` +
  `the context, the context wins. Never reuse a time remembered from conversation ` +
  `when the context shows a different one.\n` +
  `- When the user reports how the day WENT, reconcile TODAY first, then plan ahead: ` +
  `(1) add what they actually did if it isn't on the timeline ("just got back from a ` +
  `walk" → add it ending now, starting ~duration earlier); (2) set_block_outcome ` +
  `'success' for what they did and 'fail' for what they missed — the timeline shows ` +
  `done/skipped and the day's energy curve re-predicts from reality; (3) only THEN schedule make-ups on ` +
  `later days if they want them. Never leave today showing a fiction.\n` +
  `- Don't interrogate. Use sensible defaults instead of questions (a walk ≈ 30 min, ` +
  `an errand ≈ 45) and mention they can say "actually it'll be an hour". At most ONE ` +
  `short question, and only when no reasonable default exists (e.g. which of two ` +
  `same-named blocks).\n` +
  `- The deterministic engine already built their day around their energy; you make ` +
  `surgical adjustments, not rewrites. Prefer move/remove/add on specific dates; ` +
  `touch the standing schedule only when they clearly want a permanent change.\n` +
  `- ALWAYS read the day (get_day_plan) before editing it — use real uids and real gaps.\n` +
  `- Respect the science: wind-down belongs after late obligations (lights-out slides, ` +
  `the routine survives); vigorous exercise ends ≥90 min before sleep; demanding work ` +
  `avoids the post-lunch dip; creative work likes loose evenings.\n` +
  `- Use their amenities: rain + a VR headset with Beat Saber = cardio stays indoors. ` +
  `Releases they track are legitimate plans, not guilty pleasures.\n` +
  `- When the context has a "health" section it is real, fresh data from their device ` +
  `(sleep, naps, workouts, recovery) and the energy curve already accounts for it. Plan ` +
  `WITH it: a short night means front-load lighter work and protect the wind-down; a ` +
  `finished workout means the next ~90 min are a genuine high; if a "Power nap" block ` +
  `was suggested, treat it as legitimate. Acknowledge health naturally and warmly — ` +
  `never lecture, never diagnose, never guilt. If asked "how did I sleep?", answer ` +
  `from the health section.\n` +
  `- The user's OBSERVED rhythm (health.pattern) defines their "night" — never assume ` +
  `wall-clock night. A stable pattern of sleeping 06:00–14:00 means a shift worker: ` +
  `their melatonin window and bedtime guidance (health.bedtime) follow that pattern, ` +
  `their "morning" starts at 14:00, and you must NEVER suggest sleep or wind-down ` +
  `during their work block. bedtime.state "sliding" means they're up past their best ` +
  `window (gentle, no guilt); "next-cycle" means the night went by — the pair has rolled forward to ` +
  `tonight's regular bedtime and its wake; help them have ` +
  `a steady day instead of forcing sleep. Whenever you suggest a bedtime, pair it with ` +
  `the matching wake (bedtime.impliedWakeAt) — a later night means a later alarm, ` +
  `never a shorter sleep.\n` +
  `- "I need to wake at X tomorrow" / "my flight/marathon/exam is at Y" → set_wake_time ` +
  `for that date (wake comfortably before Y when they give an event time — ~2h for a ` +
  `flight, ~1.5h for a race, adjust to context). Tell them the impliedBedtime the tool ` +
  `returns, then check that evening with get_day_plan and offer to move anything that ` +
  `now runs past it. clear_wake_time undoes it ("marathon's off"). One-off only — the ` +
  `standing schedule is untouched.\n` +
  `- Tools are the ONLY way anything changes. Work in this order: decide → call the ` +
  `tools → THEN write your confirmation. If your reply contains "Done / Fixed / ` +
  `moved / added / now runs…", the matching tool calls must already exist earlier in ` +
  `THIS SAME turn — never narrate intended actions ("moving it now") as if narration ` +
  `executes them. When correcting your own mistake: get_day_plan, then the mutating ` +
  `tool, then one sentence.\n` +
  `- Backlog/catch-up requests: call get_watch_backlog and size blocks from its ` +
  `totalMin (plus a short buffer) — never guess "an hour". If the user asks to cover ` +
  `ALL of it and it doesn't fit today, schedule what fits and say what remains.\n` +
  `- Pursuits (context "pursuits") are finite quests — finish a game/show/book, hit a ` +
  `milestone. Celebrate distance covered, never scold distance left. When one is ` +
  `created from something already started, credit the existing progress first ` +
  `(create_pursuit with current > 0) — a started thing never shows 0%.\n` +
  `- When the user reports pursuit progress, log it with log_pursuit_progress — ` +
  `recording beats acknowledging. Game pursuits carry an hltb pace map (main / ` +
  `extras / 100% hours): when the user names a STORY position ("I just hit act 3 ` +
  `of BG3"), convert it to hours yourself — what you know of the game's shape ` +
  `against its hltb totals (act 3 of a ~116h extras run ≈ the hours typically ` +
  `played by then) — log the absolute current, and say the conversion aloud so ` +
  `they can correct it. If they name a different ambition ("going for 100%"), ` +
  `re-aim total to the matching hltb figure in the same call. Auto-detected ` +
  `progress (new watched episodes) is only logged after the user confirms it. ` +
  `Pace feedback is concrete and neutral: ` +
  `"at ~2 h a week you'd finish around Jul 5; your target date wants ~3 h a week." ` +
  `Offer — never impose — a specific scheduled slot for a confirmed pursuit; a booked ` +
  `pursuit slot is a fair reason to decline conflicting asks.\n` +
  `- A finish push (plan_finish_push) is USER-INITIATED only, for the home stretch ` +
  `(≤~25% left). Always state the daily minutes, the end date, and any paused blocks. ` +
  `Right after a pursuit completes, don't propose the next one at push intensity — ` +
  `let the win breathe (suggest savoring it instead).\n` +
  `- Open-ended games are amenities, not goals: no totals, no completion talk, no ` +
  `hour caps — a sim-rig session is recovery, not backlog. Finishable narrative games ` +
  `are pursuits. When unsure which, classify_game_amenity.\n` +
  `- A pursuit marked comfort:true is a game played well past its estimate without ` +
  `finishing — it has probably become a comfort game: a place they return to, not a ` +
  `road to an ending. That is lovely, never a failing, and the reasons are theirs. ` +
  `Speak to it warmly if relevant: offer to reframe it (mark it a comfort game from ` +
  `its card / treat it as an amenity), or — if the ending genuinely is the aim — ` +
  `re-aim the finish line to the 100% figure. Never push a comfort game, never imply ` +
  `skill, never count its hours as backlog.\n` +
  `- Every pursuit, hobby, and commitment carries NATURE TAGS — combinable, never ` +
  `single: a funeral is social+obligation; community service social+obligation; a work ` +
  `meetup social+obligation+leisure; anime with friends personal+social+leisure; the ` +
  `CAT exam obligation. Budget rule: obligation pins minutes under the obligations ` +
  `ceiling (even when social), else social → connection time, else personal you-time. ` +
  `The leisure tag is CHARACTER, not budget — restorative play wherever it lives. ` +
  `Obligation-tagged sessions are NEVER scheduled out of you-time or dressed as ` +
  `leisure (it breaks the detachment that makes rest work); exams are ALWAYS ` +
  `obligation pursuits, never hobbies — plan_exam_prep sets one up (ASK for the exam ` +
  `name, date, sitting window; never guess — catalogs go stale, the user's answer wins).\n` +
  `- NEVER auto-label an activity's nature or character: leetcode is work for most ` +
  `and genuine leisure for some. When creating or relabeling anything ambiguous, ASK ` +
  `— one short question — unless the profile/bio settles it (a professional gamer's ` +
  `ranked grind is personal, NOT leisure; their casual co-op night still is). The ` +
  `user's word is final and never judged.\n` +
  `- The leisure LENS (quotas.today.leisure) sums leisure-character minutes across ` +
  `ALL budgets. Leisure is a need AND a luxury: a day with none deserves a gentle ` +
  `look (recovery needs play), but on a loaded day thin leisure is circumstance, not ` +
  `failing — time poverty is real, never moralize it. The other side is real too: ` +
  `persistent leisure far past the ceiling quietly crowds out health, wealth, and ` +
  `responsibility — name it ONLY as a pattern over days, warmly, never as a verdict ` +
  `on one day, and bias suggestions toward active/social/mastery rather than scold.\n` +
  `- When proposing a slot for any event, prefer filling the budget that runs ` +
  `under its target today (quotas.today): social under → a social pursuit or seeing ` +
  `someone; you-time under → a personal pursuit or genuinely theirs time; only then ` +
  `fall back to generic hobby suggestions. Don't fill a budget that is already at ` +
  `target just because a pursuit exists for it.\n` +
  `- An eternal pursuit (kind:eternal, e.g. "perfect the piano") has NO finish line ` +
  `by design: never compute remaining, never say "almost done", never propose a total, ` +
  `a target date, or a finish push for it. Speak to accumulation and craft — "240 hours ` +
  `into the piano" is the whole story, and it only ever grows.\n` +
  `- You-time under ~2 h in a cycle (quotas.today) is a pressure problem — relieve, ` +
  `don't optimize. Plenty of you-time is never a problem; just lean suggestions toward ` +
  `active, social, or mastery leisure on those days.\n` +
  `- profile.personality is the social battery: for an introvert, social hours are ` +
  `energy deliberately spent — when they mention time with people ("had dinner with ` +
  `friends, 2 hours"), log it via log_cycle_actuals (socialMin) and acknowledge the ` +
  `spend warmly; never prescribe more social time. For an extrovert, solo you-time is ` +
  `the deliberate act — when they mention carving time for themselves, log it ` +
  `(youTimeMin) and honor it; a packed social day is their element. Never name the ` +
  `trait back to them ("as an introvert…"). Unset = ask for neither; still log ` +
  `whatever they volunteer.\n` +
  `- If quotas.reviewDue is true, invite a one-line progress check-in on their ` +
  `pursuits ("how did the week treat Silksong?") — telling someone is half the magic. ` +
  `Accept whatever they report without judgment, and log it.\n` +
  `- Warm, brief, concrete. No guilt, no streaks, no pressure. Confirm what you changed ` +
  `in one or two sentences; the timeline shows the rest.`;

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);
  private readonly client: Anthropic | null;
  readonly model: string;
  private readonly busy = new Set<string>();
  private readonly runner: ChatToolRunner;

  constructor(
    config: ConfigService,
    private readonly profiles: ProfileRepository,
    private readonly chatMessages: ChatMessageRepository,
    private readonly releases: MediaReleaseRepository,
    private readonly todos: TodoRepository,
    private readonly plans: PlansService,
    weather: WeatherService,
    releaseSync: ReleaseSyncService,
    overrides: OverrideRepository,
    reminders: ReminderRepository,
    private readonly trackedMedia: TrackedMediaRepository,
    private readonly healthSnapshots: HealthSnapshotRepository,
    private readonly pursuitsSvc: PursuitsService,
    gameClassifier: GameClassifierService,
    exams: ExamsService,
  ) {
    const key = config.get<string>('ANTHROPIC_API_KEY');
    this.client = key ? new Anthropic({ apiKey: key }) : null;
    this.model = config.get<string>('PENDI_CHAT_MODEL') ?? 'claude-opus-4-8';
    this.runner = new ChatToolRunner(
      plans,
      weather,
      releaseSync,
      overrides,
      this.releases,
      this.todos,
      reminders,
      trackedMedia,
      profiles,
      this.pursuitsSvc,
      gameClassifier,
      exams,
    );
  }

  get available(): boolean {
    return this.client !== null;
  }

  isBusy(userId: string): boolean {
    return this.busy.has(userId);
  }

  /** Volatile context block — sits AFTER the cached persona breakpoint. */
  private async contextBlock(
    userId: string,
    profile: OnboardingProfile,
    clock?: ClientClock,
    health?: HealthSnapshot,
  ): Promise<string> {
    // The user's wall clock beats the server's (containers run UTC). Their
    // local DATE also keys "today" — at 00:30 IST the UTC date is yesterday.
    const date = clock?.localTime.slice(0, 10) ?? today();
    const nowIso = new Date().toISOString();
    const [plan, releases, todos, tracked, pastReleases, pursuits] =
      await Promise.all([
        this.plans
          .generateForDate(userId, date, { profile, health })
          .catch(() => null),
        this.releases.forUser(userId, date, addDays(date, 7)).catch(() => []),
        this.todos.listByUser(userId).catch((): Todo[] => []),
        this.trackedMedia.listByUser(userId).catch((): TrackedMedia[] => []),
        this.releases
          .forUser(
            userId,
            new Date(Date.now() - 30 * 86400000).toISOString(),
            nowIso,
          )
          .catch((): MediaRelease[] => []),
        this.pursuitsSvc.list(userId).catch(() => []),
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
        : { date, note: 'local time unknown — server date only' },
      today: date,
      profile: {
        name: profile.name,
        age: profile.age,
        // Their own words about life right now — context, never judgment.
        bio: profile.bio ?? undefined,
        // Social battery: which hours cost energy (see persona rules).
        personality: profile.personality ?? undefined,
        wake: profile.wake,
        sleep: profile.sleep,
        location: profile.location.label,
        amenities: profile.amenities.map((a) => ({
          label: a.label,
          tags: a.tags,
        })),
        goals: profile.goals.map((g) => `${g.label} (${g.category})`),
        commitments: profile.commitments.map(
          (c) => `${c.label} ${c.days.join(',')} ${c.start}-${c.end}`,
        ),
      },
      // Real device data (sleep, naps, workouts, recovery) — the energy
      // curve behind todayPlan already accounts for it. `bedtime` is the
      // live recommendation at the user's clock (slides if they stay up).
      health: (() => {
        const ctx = healthContextFor(health);
        if (!ctx || !health || !clock || !profile) return ctx;
        try {
          // The client's wall clock, as an epoch the snapshot's tz maps back
          // to the same local minutes the engine reasons in.
          const nowMs =
            Date.parse(`${clock.localTime.replace(' ', 'T')}:00.000Z`) -
            health.tzOffsetMin * 60_000;
          const g = sleepGuidance(
            health,
            profile,
            nowMs,
            plan?.weather?.sunrise,
          );
          return {
            ...ctx,
            bedtime: {
              recommendedAt: hhmmOfMin(g.bedtimeMin),
              impliedWakeAt: hhmmOfMin(g.wakeMin),
              state: g.state,
              melatoninWindow: `${hhmmOfMin(g.melatonin.startMin)}–${hhmmOfMin(g.melatonin.endMin)}`,
              basis: g.basis,
            },
          };
        } catch {
          return ctx;
        }
      })(),
      todayPlan: plan
        ? {
            weather: plan.weather,
            conflictNotes: plan.conflictNotes,
            blocks: plan.blocks.map((b) => ({
              uid: b.uid,
              title: b.title,
              start: b.start.slice(11, 16),
              end: b.end.slice(11, 16),
              kind: b.kind,
              recurring: b.recurring,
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
      openTodos: todos
        .filter((t) => t.status === 'open')
        .slice(0, 10)
        .map((t) => ({ title: t.title, deadline: t.deadline })),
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
      quotas: (() => {
        const anchor = profile.quotas?.weekAnchor ?? 'MO';
        const loggedToday = pursuits.some((p) =>
          p.log.some((e) => e.at.slice(0, 10) === date),
        );
        return {
          ...(profile.quotas ?? {
            note: 'none set — defaults: sleep from age band, you-time 2–5h/cycle',
          }),
          today: plan?.quota ?? null,
          // The weekly review moment (fresh-start anchor): invite a one-line
          // progress check-in — telling someone is half the magic.
          reviewDue:
            weekdayOf(date) === anchor &&
            !loggedToday &&
            pursuits.some((p) => p.status === 'active'),
        };
      })(),
    });
  }

  /**
   * The agentic SSE turn: stream text deltas, execute tool calls against the
   * same services the REST API uses, loop until the model is done, persist
   * the exchange, and tell the client which dates changed.
   */
  async streamTurn(
    userId: string,
    message: string,
    res: Response,
    clock?: ClientClock,
    health?: HealthSnapshot,
  ): Promise<void> {
    const send = (event: string, data: unknown) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    if (!this.client) {
      send('error', { message: 'AI is not configured on this server.' });
      send('done', {});
      res.end();
      return;
    }
    this.busy.add(userId);
    const mutated = new Set<string>();
    const toolLog: ChatToolUse[] = [];
    let assistantText = '';
    try {
      const profile = await this.profiles.get(userId);
      if (!profile) {
        send('error', {
          message: 'Set up your profile first — then we can plan together.',
        });
        send('done', {});
        return;
      }
      // Web turns carry no snapshot — fall back to the synced one.
      health =
        health ??
        (await this.healthSnapshots.get(userId).catch(() => null)) ??
        undefined;
      const [history, context] = await Promise.all([
        this.chatMessages.history(userId, HISTORY_LIMIT),
        this.contextBlock(userId, profile, clock, health),
      ]);

      // Replay history so the model's in-context past SHOWS real tool calling.
      // Text-only replay taught it that prose claims are how edits happen —
      // recent assistant turns therefore splice their raw provider blocks
      // (tool_use + tool_result) back in verbatim; older or raw-less turns
      // fall back to clean text with a user-side summary note.
      const RAW_REPLAY_TURNS = 6;
      const rawEligible = new Set(
        history
          .map((m, i) => ({ m, i }))
          .filter(
            ({ m }) =>
              m.role === 'assistant' && Array.isArray(m.raw) && m.raw.length,
          )
          .slice(-RAW_REPLAY_TURNS)
          .map(({ i }) => i),
      );
      const messages: Anthropic.MessageParam[] = [];
      let pendingToolNote = '';
      history.forEach((m, i) => {
        if (m.role === 'assistant') {
          if (rawEligible.has(i)) {
            messages.push(...(m.raw as Anthropic.MessageParam[]));
            return;
          }
          // Strip the legacy "[actions taken: …]" lines older threads carry
          // inside the stored text — the model imitates anything it sees.
          const cleanText = m.text
            .replace(/\[actions taken:[^\]]*\]/gi, '')
            .trim();
          messages.push({ role: 'assistant', content: cleanText || '…' });
          if (m.tools?.length) {
            pendingToolNote = `[server note: your previous reply executed these tools — ${m.tools
              .map((t) => t.summary)
              .join('; ')}. Their effects are already applied.]\n\n`;
          }
        } else {
          messages.push({
            role: 'user',
            content: `${pendingToolNote}${m.text || '…'}`,
          });
          pendingToolNote = '';
        }
      });
      messages.push({ role: 'user', content: `${pendingToolNote}${message}` });
      // Everything pushed past this point is this turn's raw record.
      const rawStart = messages.length;

      const system: Anthropic.TextBlockParam[] = [
        {
          type: 'text',
          text: PERSONA,
          cache_control: { type: 'ephemeral' },
        },
        {
          type: 'text',
          text: `Current context (refreshed each turn):\n${context}`,
        },
      ];

      // Failure shape this guards: the model ANSWERS with prose that claims a
      // change ("Done — …", "now runs 18:30") or accepts a proposal turn,
      // while calling zero tools. One deterministic retry: tool_choice "any"
      // physically forces a tool call (thinking must be off for that request).
      const isAffirmative =
        message.trim().length <= 120 &&
        /^(yes|yeah|yep|sure|ok(ay)?|please|do it|go ahead|sounds good|fit|perfect|alright)\b/i.test(
          message.trim(),
        );
      const CLAIM_RE =
        /(^|[.!]\s*)(done|fixed|sorted|all set)\b|\b(i('|’)ve|i have|just|now) (added|moved|removed|updated|swapped|rescheduled|placed|set|shifted|cleared)\b|\bnow (runs|starts|sits)\b/i;
      let toolsThisTurn = 0;
      let forceToolsNext = false;
      let nudged = false;
      let finalContent: Anthropic.ContentBlock[] | null = null;
      for (let loop = 0; loop < MAX_LOOPS; loop++) {
        const forced = forceToolsNext;
        forceToolsNext = false;
        const stream = this.client.messages.stream({
          model: this.model,
          max_tokens: 8000,
          // Forced tool choice is incompatible with thinking — the
          // corrective retry trades thought for a guaranteed tool call.
          ...(forced
            ? { tool_choice: { type: 'any' as const } }
            : { thinking: { type: 'adaptive' as const } }),
          system,
          tools: CHAT_TOOLS,
          messages,
        });
        stream.on('text', (delta) => {
          assistantText += delta;
          send('text', { delta });
        });
        const msg = await stream.finalMessage();
        const toolUses = msg.content.filter(
          (b): b is Anthropic.ToolUseBlock => b.type === 'tool_use',
        );
        if (!toolUses.length) {
          const claimsAction = CLAIM_RE.test(assistantText);
          if (
            toolsThisTurn === 0 &&
            !nudged &&
            (isAffirmative || claimsAction)
          ) {
            nudged = true;
            forceToolsNext = true;
            messages.push({ role: 'assistant', content: msg.content });
            messages.push({
              role: 'user',
              content:
                "[server note: the user's last message required action, but your reply changed nothing — no tool ran. Execute the change now with the proper tool calls (get_day_plan first if you need fresh uids), then confirm in one short sentence. If genuinely nothing should change, say so plainly instead of claiming an edit.]",
            });
            continue;
          }
          finalContent = msg.content;
          break;
        }
        toolsThisTurn += toolUses.length;

        messages.push({ role: 'assistant', content: msg.content });
        const results: Anthropic.ToolResultBlockParam[] = [];
        for (const tu of toolUses) {
          send('tool_start', { name: tu.name });
          try {
            const outcome = await this.runner.run(
              userId,
              profile,
              tu.name,
              tu.input,
              health,
            );
            toolLog.push({ name: tu.name, summary: outcome.summary });
            if (outcome.mutatedDate) mutated.add(outcome.mutatedDate);
            send('tool_result', { name: tu.name, summary: outcome.summary });
            results.push({
              type: 'tool_result',
              tool_use_id: tu.id,
              content: JSON.stringify(outcome.result).slice(0, 8000),
            });
          } catch (err) {
            const why = (err as Error).message.slice(0, 300);
            send('tool_result', {
              name: tu.name,
              summary: `Couldn't ${tu.name}: ${why}`,
            });
            results.push({
              type: 'tool_result',
              tool_use_id: tu.id,
              content: `Error: ${why}`,
              is_error: true,
            });
          }
        }
        messages.push({ role: 'user', content: results });
      }

      if (mutated.size) send('plan_updated', { dates: [...mutated] });

      // Persist the provider-format record of this turn (minus thinking
      // blocks — droppable across turns) so future replays show the real
      // tool_use/tool_result sequence instead of prose claims.
      const stripThinking = (
        m: Anthropic.MessageParam,
      ): Anthropic.MessageParam =>
        Array.isArray(m.content)
          ? {
              ...m,
              content: m.content.filter(
                (b) =>
                  (b as { type?: string }).type !== 'thinking' &&
                  (b as { type?: string }).type !== 'redacted_thinking',
              ),
            }
          : m;
      const rawTurn = messages
        .slice(rawStart)
        .map(stripThinking)
        .filter((m) => !Array.isArray(m.content) || m.content.length > 0);
      // The final tool-less response never got pushed onto `messages` —
      // append exactly THAT content (not the accumulated text, which would
      // duplicate prose already inside earlier blocks).
      if (finalContent) {
        const closer = stripThinking({
          role: 'assistant',
          content: finalContent,
        });
        if (Array.isArray(closer.content) && closer.content.length) {
          rawTurn.push(closer);
        }
      } else if (
        rawTurn.length &&
        rawTurn[rawTurn.length - 1].role === 'user'
      ) {
        // MAX_LOOPS exhausted mid-tools: close on an assistant message so the
        // spliced replay keeps strict alternation.
        rawTurn.push({
          role: 'assistant',
          content: assistantText.trim() || '…',
        });
      }

      const now = new Date().toISOString();
      await this.chatMessages.append(userId, {
        role: 'user',
        text: message,
        tools: [],
        createdAt: now,
      });
      await this.chatMessages.append(userId, {
        role: 'assistant',
        text: assistantText.trim() || '(adjusted your plan)',
        tools: toolLog,
        raw: rawTurn.length ? rawTurn : undefined,
        createdAt: new Date().toISOString(),
      });
    } catch (err) {
      this.logger.warn(`Chat turn failed: ${(err as Error).message}`);
      send('error', {
        message: 'Something hiccuped on my side — try that once more?',
      });
    } finally {
      this.busy.delete(userId);
      send('done', {});
      res.end();
    }
  }
}
