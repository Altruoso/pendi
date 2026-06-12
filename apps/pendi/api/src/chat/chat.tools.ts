import type Anthropic from '@anthropic-ai/sdk';
import { recommendFeeds, inferRegion } from '@pendi/presets';
import {
  TrackMediaRequest,
  type HealthSnapshot,
  type OnboardingProfile,
} from '@pendi/types';
import { z } from 'zod';
import { needMinFor } from '@pendi/engine';
import { PlansService, addDays, today } from '../plans/plans.service';
import { WeatherService } from '../weather/weather.service';
import { ReleaseSyncService } from '../media/release-sync.service';
import { OverrideRepository } from '../plans/plans.repository';
import {
  MediaReleaseRepository,
  TrackedMediaRepository,
} from '../media/media.repository';
import { computeBacklog } from '../media/backlog';
import { ReminderRepository, TodoRepository } from '../todos/todos.repository';
import { ProfileRepository } from '../profile/profile.repository';
import { PursuitsService } from '../pursuits/pursuits.service';
import { GameClassifierService } from '../pursuits/game-classifier.service';
import { pursuitContextFor } from '../pursuits/pursuit-context';

/** What a tool run hands back to the loop + the UI chips. */
export interface ToolOutcome {
  /** JSON-able result for the model. */
  result: unknown;
  /** One human line for the chat's activity chip. */
  summary: string;
  /** Date whose plan changed (drives the `plan_updated` event). */
  mutatedDate?: string;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

const AddEvent = z.object({
  date: z.string().regex(DATE),
  title: z.string().min(1).max(120),
  startLocal: z.string().regex(CLOCK),
  durationMin: z.number().int().min(5).max(720),
  kind: z
    .enum(['work', 'rest', 'movement', 'meal', 'connection', 'personal'])
    .default('personal'),
  activityType: z
    .enum(['movement', 'focus', 'leisure', 'rest', 'meal', 'other'])
    .default('other'),
});
const MoveBlock = z.object({
  date: z.string().regex(DATE),
  uid: z.string().min(1),
  startLocal: z.string().regex(CLOCK),
  durationMin: z.number().int().min(5).max(720).optional(),
});
const RemoveBlock = z.object({
  date: z.string().regex(DATE),
  uid: z.string().min(1),
});
const SetOutcome = z.object({
  date: z.string().regex(DATE),
  uid: z.string().min(1),
  outcome: z.enum(['success', 'fail']),
});
const UpdateRecurring = z.object({
  uid: z.string().min(1),
  title: z.string().min(1).max(120).optional(),
  startLocal: z.string().regex(CLOCK).optional(),
  durationMin: z.number().int().min(5).max(720).optional(),
  days: z.array(z.enum(['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'])).optional(),
});
const RemoveRecurring = z.object({
  uid: z.string().min(1),
});
const SetWakeTime = z.object({
  date: z.string().regex(DATE),
  wakeLocal: z.string().regex(CLOCK),
});
const ClearWakeTime = z.object({ date: z.string().regex(DATE) });
const CreateTodoTool = z.object({
  title: z.string().min(1).max(200),
  deadline: z.string().regex(DATE).optional(),
  remindAt: z.iso.datetime().optional(),
});
const CreateReminderTool = z.object({
  message: z.string().min(1).max(300),
  dueAt: z.iso.datetime(),
  email: z.boolean().default(false),
});
const CreatePursuitTool = z.object({
  title: z.string().min(1).max(120),
  kind: z.enum([
    'finish-game',
    'finish-show',
    'finish-book',
    'milestone',
    'one-off',
    'eternal',
  ]),
  nature: z
    .array(z.enum(['personal', 'social', 'obligation', 'leisure']))
    .optional(),
  unit: z
    .enum(['hours', 'percent', 'episodes', 'chapters', 'pages', 'sessions'])
    .default('hours'),
  total: z.number().positive().optional(),
  current: z.number().min(0).default(0),
  targetDate: z.string().regex(DATE).optional(),
});
const LogPursuitProgressTool = z
  .object({
    pursuitId: z.string().min(1),
    delta: z.number().optional(),
    current: z.number().min(0).optional(),
    total: z.number().positive().optional(),
    note: z.string().max(200).optional(),
  })
  .refine((v) => v.delta != null || v.current != null, {
    message: 'delta or current required',
  });
const PlanFinishPushTool = z.object({
  pursuitId: z.string().min(1),
  from: z.string().regex(DATE),
  to: z.string().regex(DATE),
  dailyMin: z.number().int().min(30).max(240).optional(),
});
const CancelFinishPushTool = z.object({ pursuitId: z.string().min(1) });
const SetQuotasTool = z.object({
  sleepMin: z.number().int().min(360).max(720).optional(),
  youTimeMin: z.number().int().min(60).max(480).optional(),
  socialMin: z.number().int().min(0).max(480).optional(),
  obligatedMaxMin: z.number().int().min(0).max(960).optional(),
  weekAnchor: z.enum(['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']).optional(),
});
const ClassifyGameTool = z.object({ title: z.string().min(1).max(200) });
const LogCycleActualsTool = z
  .object({
    date: z.iso.date().optional(),
    socialMin: z.number().int().min(0).max(1440).optional(),
    youTimeMin: z.number().int().min(0).max(1440).optional(),
  })
  .refine((v) => v.socialMin != null || v.youTimeMin != null, {
    message: 'log at least one of socialMin / youTimeMin',
  });

/** Tool schemas — descriptions are prescriptive about WHEN to call each. */
export const CHAT_TOOLS: Anthropic.Tool[] = [
  {
    name: 'get_day_plan',
    description:
      "Fetch the user's plan for a date (blocks with uid/start/end/kind, conflict notes, day balance). ALWAYS call this before adding, moving, or removing anything on that date — you need the real uids and free gaps, never guess them.",
    input_schema: {
      type: 'object',
      properties: {
        date: { type: 'string', description: 'YYYY-MM-DD' },
      },
      required: ['date'],
    },
  },
  {
    name: 'get_weather',
    description:
      'Forecast/observed weather for a date. Call when the user mentions weather or when suggesting outdoor vs indoor activities.',
    input_schema: {
      type: 'object',
      properties: { date: { type: 'string', description: 'YYYY-MM-DD' } },
      required: ['date'],
    },
  },
  {
    name: 'list_upcoming_releases',
    description:
      "Upcoming releases (episodes/chapters/games) for the user's tracked media. Call when discussing what to watch/play or planning leisure time.",
    input_schema: {
      type: 'object',
      properties: {
        days: { type: 'integer', description: 'Look-ahead window, default 7' },
      },
    },
  },
  {
    name: 'add_event',
    description:
      'Add a one-off event to a specific date (a meeting, an errand, a workout). Call after get_day_plan confirms the slot makes sense. Overlaps with existing blocks are allowed when the user asks for them.',
    input_schema: {
      type: 'object',
      properties: {
        date: { type: 'string' },
        title: { type: 'string' },
        startLocal: { type: 'string', description: 'HH:MM 24h' },
        durationMin: { type: 'integer' },
        kind: {
          type: 'string',
          enum: ['work', 'rest', 'movement', 'meal', 'connection', 'personal'],
        },
        activityType: {
          type: 'string',
          enum: ['movement', 'focus', 'leisure', 'rest', 'meal', 'other'],
        },
      },
      required: ['date', 'title', 'startLocal', 'durationMin'],
    },
  },
  {
    name: 'move_block',
    description:
      'Move (and optionally resize) one block on ONE date — e.g. push wind-down after a late class, shift reading to 21:00. Use the uid from get_day_plan. This changes that day only; for every-day changes use update_recurring_block.',
    input_schema: {
      type: 'object',
      properties: {
        date: { type: 'string' },
        uid: { type: 'string' },
        startLocal: { type: 'string', description: 'HH:MM 24h' },
        durationMin: { type: 'integer', description: 'Optional new duration' },
      },
      required: ['date', 'uid', 'startLocal'],
    },
  },
  {
    name: 'remove_block_for_day',
    description:
      "Remove a block from ONE date (skip today's gym, drop a suggestion). Recurring blocks are excluded just for that day; one-off events are deleted. For something the user MEANT to do but didn't, prefer set_block_outcome('fail') — it keeps the honest record visible.",
    input_schema: {
      type: 'object',
      properties: { date: { type: 'string' }, uid: { type: 'string' } },
      required: ['date', 'uid'],
    },
  },
  {
    name: 'set_block_outcome',
    description:
      "Record how a block ACTUALLY went: 'success' when the user says they did it, 'fail' when they missed/skipped it. ALWAYS call this when the user reports reality ('I couldn't do piano today', 'got my run in'). It shows on the timeline (done/skipped) and feeds the energy re-prediction — never silently delete a missed block instead.",
    input_schema: {
      type: 'object',
      properties: {
        date: { type: 'string' },
        uid: { type: 'string' },
        outcome: { type: 'string', enum: ['success', 'fail'] },
      },
      required: ['date', 'uid', 'outcome'],
    },
  },
  {
    name: 'update_recurring_block',
    description:
      'Change a recurring block on ALL upcoming days (retitle, new time, new duration, different weekdays). Only for standing-schedule changes the user clearly wants everywhere; day-specific tweaks use move_block.',
    input_schema: {
      type: 'object',
      properties: {
        uid: { type: 'string' },
        title: { type: 'string' },
        startLocal: { type: 'string' },
        durationMin: { type: 'integer' },
        days: {
          type: 'array',
          items: {
            type: 'string',
            enum: ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'],
          },
        },
      },
      required: ['uid'],
    },
  },
  {
    name: 'set_wake_time',
    description:
      "Set a ONE-OFF wake time for a date — 'I need to be up at 05:00 tomorrow, marathon/flight/early meeting'. The day's energy curve, grogginess window and wake marker re-anchor to it, and the PREVIOUS night's recommended bedtime automatically back-plans to wake − sleep need. The result includes impliedBedtime: tell the user, and offer to move any late-evening blocks that now collide with it. This does NOT change the standing schedule.",
    input_schema: {
      type: 'object',
      properties: {
        date: { type: 'string', description: 'YYYY-MM-DD the user wakes up' },
        wakeLocal: { type: 'string', description: 'HH:MM 24h' },
      },
      required: ['date', 'wakeLocal'],
    },
  },
  {
    name: 'clear_wake_time',
    description:
      "Remove a previously set one-off wake time for a date (the plan returns to the profile wake). Call when the user cancels the early start ('marathon's off').",
    input_schema: {
      type: 'object',
      properties: { date: { type: 'string', description: 'YYYY-MM-DD' } },
      required: ['date'],
    },
  },
  {
    name: 'get_watch_backlog',
    description:
      "Aired-but-unwatched episodes per tracked series, with per-episode and total minutes. ALWAYS call this before scheduling catch-up/backlog watching — size the block from totalMin (plus a small buffer), never guess. If totalMin exceeds the free time today, schedule what fits and say what's left.",
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'remove_recurring_block',
    description:
      "Remove a recurring block from the standing schedule ENTIRELY — every upcoming day. Use when the user quit/finished something ('my CAT classes ended', 'I dropped the gym class'). If the block came from a commitment, goal or meal, its profile entry is cleaned up too. For a single day use remove_block_for_day instead; for a missed day report use set_block_outcome.",
    input_schema: {
      type: 'object',
      properties: { uid: { type: 'string' } },
      required: ['uid'],
    },
  },
  {
    name: 'create_todo',
    description:
      'Add a to-do (optionally with a deadline and a reminder datetime). Call when the user mentions something they must not forget that is a task, not a scheduled block.',
    input_schema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        deadline: { type: 'string', description: 'YYYY-MM-DD' },
        remindAt: { type: 'string', description: 'ISO datetime' },
      },
      required: ['title'],
    },
  },
  {
    name: 'create_reminder',
    description:
      'Schedule a one-off nudge at a specific datetime ("remind me Friday 6pm to confirm the venue"). For tasks with substance prefer create_todo.',
    input_schema: {
      type: 'object',
      properties: {
        message: { type: 'string' },
        dueAt: { type: 'string', description: 'ISO datetime' },
        email: { type: 'boolean' },
      },
      required: ['message', 'dueAt'],
    },
  },
  {
    name: 'track_media',
    description:
      'Start tracking a show/manga/game/book for release alerts. Requires provider+externalId from a prior search — when the user names a title you have not seen ids for, ask them to add it from the Reader, or use list_upcoming_releases to check what is already tracked.',
    input_schema: {
      type: 'object',
      properties: {
        provider: { type: 'string' },
        externalId: { type: 'string' },
        kind: {
          type: 'string',
          enum: [
            'anime',
            'manga',
            'movie',
            'tv',
            'game',
            'book',
            'webtoon',
            'fiction',
          ],
        },
        title: { type: 'string' },
      },
      required: ['provider', 'externalId', 'kind', 'title'],
    },
  },
  {
    name: 'recommend_feeds',
    description:
      "Curated RSS feeds matching the user's interests; the user adds them from the Reader tab. Call when they ask what to read/follow.",
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'list_pursuits',
    description:
      "The user's finite quests (finish a game/show/book, milestones) with progress, goal distance (remaining/total) and pace. Call before logging progress, discussing finishing anything, or planning a finish push — you need real pursuit ids.",
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'create_pursuit',
    description:
      "Create a pursuit — something the user wants to see through. Most are finite (a story game, a book, a milestone); kind 'eternal' is a lifelong practice with no finish line. `nature` says who it serves: 'personal' (default — play, craft, rest), 'social' (shared quests), 'obligation' (owed to self/parents/career — the CAT or GRE exam, a certification, a thesis; its sessions count toward the obligated ceiling, never out of leisure). Credit pre-existing progress via `current` — never start a started thing at zero. For tracked shows/games prefer promoting from the Goals tab lists.",
    input_schema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        kind: {
          type: 'string',
          enum: [
            'finish-game',
            'finish-show',
            'finish-book',
            'milestone',
            'one-off',
            'eternal',
          ],
        },
        nature: {
          type: 'array',
          items: {
            type: 'string',
            enum: ['personal', 'social', 'obligation', 'leisure'],
          },
          description:
            "COMBINABLE nature tags: a funeral is ['social','obligation']; community service ['social','obligation']; a work meetup ['social','obligation','leisure']; anime with friends ['personal','social','leisure']; the CAT exam ['obligation']. 'leisure' marks restorative-play CHARACTER, the others pick the time budget (obligation wins, then social). NEVER assume an activity's character — leetcode is work for most and leisure for some; when ambiguous ASK the user (their profile/bio may settle it: a pro gamer's ranked grind is personal, NOT leisure).",
        },
        unit: {
          type: 'string',
          enum: [
            'hours',
            'percent',
            'episodes',
            'chapters',
            'pages',
            'sessions',
          ],
        },
        total: {
          type: 'number',
          description: 'The finish line, in units (e.g. HLTB hours)',
        },
        current: {
          type: 'number',
          description: 'Progress already made, in units',
        },
        targetDate: { type: 'string', description: 'YYYY-MM-DD, optional' },
      },
      required: ['title', 'kind'],
    },
  },
  {
    name: 'log_pursuit_progress',
    description:
      "ALWAYS call when the user reports pursuit progress ('played two hours of Silksong', 'finished chapter 40', 'I'm at 80% in RDR2', 'I just reached act 3'). Pass a signed `delta` or an absolute `current` in the pursuit's units; `total` re-aims the finish line in the same call ('going for 100%' → the completionist hours). For STORY positions on games, convert to hours yourself using the pursuit's hltb pace map + what you know of the game (act 3 of a 116h run ≈ the hours typically played by then), log the absolute `current`, and say the conversion out loud so the user can correct it. Auto-detected progress (new watched episodes) must be confirmed by the user before logging. Recording progress is half the magic — never just acknowledge it in words.",
    input_schema: {
      type: 'object',
      properties: {
        pursuitId: { type: 'string' },
        delta: { type: 'number', description: 'Signed change in units' },
        current: { type: 'number', description: 'Absolute progress in units' },
        note: { type: 'string' },
      },
      required: ['pursuitId'],
    },
  },
  {
    name: 'plan_finish_push',
    description:
      'Book entertainment hours across a date range to finish a near-complete pursuit (a temporary schedule layer — everything returns to normal after the end date; some discretionary blocks may pause). ONLY when the user explicitly asks for a push. Eligible when ≤~25% remains. Tell the user the daily minutes, which blocks paused, and that the range ends on `to`.',
    input_schema: {
      type: 'object',
      properties: {
        pursuitId: { type: 'string' },
        from: { type: 'string', description: 'YYYY-MM-DD' },
        to: { type: 'string', description: 'YYYY-MM-DD (≤14 days after from)' },
        dailyMin: {
          type: 'integer',
          description: 'Optional minutes/day (45–120 honored)',
        },
      },
      required: ['pursuitId', 'from', 'to'],
    },
  },
  {
    name: 'cancel_finish_push',
    description:
      "Cancel a pursuit's active finish push — paused blocks return immediately. Call when the user changes their mind ('cancel the RDR2 push').",
    input_schema: {
      type: 'object',
      properties: { pursuitId: { type: 'string' } },
      required: ['pursuitId'],
    },
  },
  {
    name: 'set_quotas',
    description:
      "Set the user's per-cycle time quotas (minutes per wake→sleep cycle): sleep target, 'you time' target, optional ceiling on obligated time, and the weekly review anchor day. Call when the user states a budget ('I want 8 hours of sleep', 'cap my work at 9 hours a day'). Omitted fields keep their current value semantics — pass only what changed plus what's already set.",
    input_schema: {
      type: 'object',
      properties: {
        sleepMin: {
          type: 'integer',
          description: 'Sleep target, minutes/cycle (360–720)',
        },
        youTimeMin: {
          type: 'integer',
          description:
            'Solo you-time target, minutes/cycle (60–480) — social is its own field',
        },
        socialMin: {
          type: 'integer',
          description:
            'Social/connection target, minutes/cycle (0–480; 0 is a valid choice)',
        },
        obligatedMaxMin: {
          type: 'integer',
          description: 'Obligated ceiling, minutes/cycle',
        },
        weekAnchor: {
          type: 'string',
          enum: ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'],
          description: 'Weekly review/reset landmark',
        },
      },
    },
  },
  {
    name: 'log_cycle_actuals',
    description:
      "Record how many minutes of social time and/or solo you-time ACTUALLY happened in a cycle — reality the plan can't see. Call when the user reports it ('had dinner with friends for two hours' → socialMin:120; 'finally got an afternoon to myself, ~3h' → youTimeMin:180). Convert hours to minutes; date defaults to today. Merge semantics: only the fields you pass change.",
    input_schema: {
      type: 'object',
      properties: {
        date: { type: 'string', description: 'YYYY-MM-DD (default today)' },
        socialMin: {
          type: 'integer',
          description: 'Social/connection minutes that actually happened',
        },
        youTimeMin: {
          type: 'integer',
          description: 'Solo you-time minutes that actually happened',
        },
      },
    },
  },
  {
    name: 'classify_game_amenity',
    description:
      'Is a game an open-ended setup (amenity — sessions forever, like Gran Turismo on a sim rig or Beat Saber) or a finishable story (pursuit — like Silksong)? Call when adding or discussing a game whose nature is unclear. Amenity games get no totals, no completion talk, no hour caps.',
    input_schema: {
      type: 'object',
      properties: { title: { type: 'string' } },
      required: ['title'],
    },
  },
];

/** Executes one tool call, scoped to the user. Throws → reported as tool error. */
export class ChatToolRunner {
  constructor(
    private readonly plans: PlansService,
    private readonly weather: WeatherService,
    private readonly releaseSync: ReleaseSyncService,
    private readonly overrides: OverrideRepository,
    private readonly releases: MediaReleaseRepository,
    private readonly todos: TodoRepository,
    private readonly reminders: ReminderRepository,
    private readonly trackedMedia: TrackedMediaRepository,
    private readonly profiles: ProfileRepository,
    private readonly pursuits: PursuitsService,
    private readonly gameClassifier: GameClassifierService,
  ) {}

  async run(
    userId: string,
    profile: OnboardingProfile,
    name: string,
    input: unknown,
    health?: HealthSnapshot,
  ): Promise<ToolOutcome> {
    switch (name) {
      case 'get_day_plan': {
        const { date } = z
          .object({ date: z.string().regex(DATE) })
          .parse(input);
        const plan = await this.plans.generateForDate(userId, date, {
          profile,
          health,
        });
        return {
          result: {
            date,
            balance: plan.balance,
            conflictNotes: plan.conflictNotes,
            blocks: plan.blocks.map((b) => ({
              uid: b.uid,
              title: b.title,
              start: b.start.slice(11, 16),
              end: b.end.slice(11, 16),
              kind: b.kind,
              recurring: b.recurring,
            })),
          },
          summary: `Read the plan for ${date}`,
        };
      }
      case 'get_weather': {
        const { date } = z
          .object({ date: z.string().regex(DATE) })
          .parse(input);
        const w = await this.weather.forLocationOnDate(profile.location, date);
        return {
          result: w ?? { note: 'No forecast available for that date.' },
          summary: `Checked the weather for ${date}`,
        };
      }
      case 'get_watch_backlog': {
        const nowIso = new Date().toISOString();
        const lookback = new Date(Date.now() - 30 * 86400000).toISOString();
        const horizon = new Date(Date.now() + 15 * 86400000).toISOString();
        const [tracked, releases] = await Promise.all([
          this.trackedMedia.listByUser(userId),
          this.releases.forUser(userId, lookback, horizon),
        ]);
        const backlog = computeBacklog(tracked, releases, nowIso);
        const totalMin = backlog.reduce((a, b) => a + (b.totalMin ?? 0), 0);
        return {
          result: { series: backlog, totalMin },
          summary: backlog.length
            ? `Backlog: ${backlog
                .map(
                  (b) =>
                    `${b.title} ${b.unwatched.length} eps${b.totalMin ? ` (~${b.totalMin}m)` : ''}`,
                )
                .join(', ')}`
            : 'Backlog is clear',
        };
      }
      case 'list_upcoming_releases': {
        const { days } = z
          .object({ days: z.number().int().min(1).max(30).default(7) })
          .parse(input ?? {});
        const releases = await this.releases.forUser(
          userId,
          today(),
          addDays(today(), days),
        );
        return {
          result: releases,
          summary: `Looked up releases (${releases.length} in the next ${days}d)`,
        };
      }
      case 'add_event': {
        const req = AddEvent.parse(input);
        const uid = `evt-llm-${Math.random().toString(36).slice(2, 8)}`;
        await this.plans.applyOverride(
          userId,
          {
            date: req.date,
            uid,
            op: 'add',
            patch: {
              title: req.title,
              startLocal: req.startLocal,
              durationMin: req.durationMin,
              kind: req.kind,
              activityType: req.activityType,
            },
          },
          'llm',
        );
        return {
          result: { ok: true, uid },
          summary: `Added "${req.title}" at ${req.startLocal} on ${req.date}`,
          mutatedDate: req.date,
        };
      }
      case 'move_block': {
        const req = MoveBlock.parse(input);
        const overrides = await this.overrides.byDate(userId, req.date);
        const existingAdd = overrides.find(
          (o) => o.uid === req.uid && o.op === 'add',
        );
        const patch = {
          ...(existingAdd?.patch ?? {}),
          startLocal: req.startLocal,
          ...(req.durationMin ? { durationMin: req.durationMin } : {}),
        };
        await this.plans.applyOverride(
          userId,
          {
            date: req.date,
            uid: req.uid,
            op: existingAdd ? 'add' : 'modify',
            patch,
          },
          'llm',
        );
        return {
          result: { ok: true },
          summary: `Moved ${req.uid} to ${req.startLocal} on ${req.date}`,
          mutatedDate: req.date,
        };
      }
      case 'set_block_outcome': {
        const req = SetOutcome.parse(input);
        const overrides = await this.overrides.byDate(userId, req.date);
        const existingAdd = overrides.find(
          (o) => o.uid === req.uid && o.op === 'add',
        );
        const existingModify = overrides.find(
          (o) => o.uid === req.uid && o.op === 'modify',
        );
        await this.plans.applyOverride(
          userId,
          {
            date: req.date,
            uid: req.uid,
            op: existingAdd ? 'add' : 'modify',
            patch: {
              ...(existingAdd?.patch ?? existingModify?.patch ?? {}),
              outcome: req.outcome,
            },
          },
          'llm',
        );
        return {
          result: { ok: true },
          summary:
            req.outcome === 'success'
              ? `Marked ${req.uid} as done on ${req.date}`
              : `Marked ${req.uid} as skipped on ${req.date}`,
          mutatedDate: req.date,
        };
      }
      case 'remove_block_for_day': {
        const req = RemoveBlock.parse(input);
        const overrides = await this.overrides.byDate(userId, req.date);
        const isAdd = overrides.some(
          (o) => o.uid === req.uid && o.op === 'add',
        );
        if (isAdd) {
          await this.plans.removeOverride(userId, req.date, req.uid);
        } else {
          await this.plans.applyOverride(
            userId,
            { date: req.date, uid: req.uid, op: 'exclude' },
            'llm',
          );
        }
        return {
          result: { ok: true },
          summary: `Removed ${req.uid} from ${req.date}`,
          mutatedDate: req.date,
        };
      }
      case 'set_wake_time': {
        const req = SetWakeTime.parse(input);
        await this.plans.applyOverride(
          userId,
          {
            date: req.date,
            uid: 'wake',
            op: 'modify',
            patch: { startLocal: req.wakeLocal },
          },
          'llm',
        );
        const [h, m] = req.wakeLocal.split(':').map(Number);
        const bed = (h * 60 + m - needMinFor(profile) + 1440) % 1440;
        const impliedBedtime = `${String(Math.floor(bed / 60)).padStart(2, '0')}:${String(bed % 60).padStart(2, '0')}`;
        return {
          result: { ok: true, wake: req.wakeLocal, impliedBedtime },
          summary: `Wake set to ${req.wakeLocal} on ${req.date} (lights out ~${impliedBedtime} the night before)`,
          mutatedDate: req.date,
        };
      }

      case 'clear_wake_time': {
        const req = ClearWakeTime.parse(input);
        await this.plans.removeOverride(userId, req.date, 'wake');
        return {
          result: { ok: true },
          summary: `Cleared the one-off wake time on ${req.date}`,
          mutatedDate: req.date,
        };
      }

      case 'update_recurring_block': {
        const req = UpdateRecurring.parse(input);
        const version = await this.plans.getSchedule(userId, today());
        if (!version) throw new Error('No standing schedule yet');
        const exists = version.blocks.some((b) => b.uid === req.uid);
        if (!exists) throw new Error(`No recurring block with uid ${req.uid}`);
        const blocks = version.blocks.map((b) =>
          b.uid === req.uid
            ? {
                ...b,
                title: req.title ?? b.title,
                startLocal: req.startLocal ?? b.startLocal,
                durationMin: req.durationMin ?? b.durationMin,
                rrule: req.days?.length
                  ? req.days.length >= 7
                    ? 'FREQ=DAILY'
                    : `FREQ=WEEKLY;BYDAY=${req.days.join(',')}`
                  : b.rrule,
              }
            : b,
        );
        await this.plans.appendVersion(userId, {
          blocks,
          validFrom: today(),
          validUntil: null,
          source: 'llm',
        });
        // Day changes on a goal block also belong on the profile goal —
        // otherwise the next "recreate schedule" would forget them.
        if (req.days?.length && req.uid.startsWith('goal-')) {
          const stem = req.uid.slice('goal-'.length);
          const slugify = (x: string) =>
            x
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, '-')
              .replace(/^-|-$/g, '');
          const fresh = await this.profiles.get(userId).catch(() => null);
          if (fresh) {
            const goals = fresh.goals.map((g) =>
              slugify(g.label) === stem
                ? {
                    ...g,
                    byDays: req.days!.length >= 7 ? undefined : req.days,
                    cadencePerWeek: req.days!.length,
                  }
                : g,
            );
            await this.profiles
              .save(userId, { ...fresh, goals })
              .catch(() => {});
          }
        }
        return {
          result: { ok: true },
          summary: `Updated the standing schedule for ${req.uid}`,
          mutatedDate: today(),
        };
      }
      case 'remove_recurring_block': {
        const req = RemoveRecurring.parse(input);
        const version = await this.plans.getSchedule(userId, today());
        if (!version) throw new Error('No standing schedule yet');
        const exists = version.blocks.some((b) => b.uid === req.uid);
        if (!exists) throw new Error(`No recurring block with uid ${req.uid}`);
        // appendVersion also prunes the profile source (commitment/goal/meal).
        await this.plans.appendVersion(userId, {
          blocks: version.blocks.filter((b) => b.uid !== req.uid),
          validFrom: today(),
          validUntil: null,
          source: 'llm',
        });
        return {
          result: { ok: true },
          summary: `Removed ${req.uid} from the standing schedule`,
          mutatedDate: today(),
        };
      }
      case 'create_todo': {
        const req = CreateTodoTool.parse(input);
        const todo = await this.todos.createFor(userId, {
          title: req.title,
          deadline: req.deadline,
          remindAt: req.remindAt,
          status: 'open',
          createdAt: new Date().toISOString(),
        });
        if (req.remindAt) {
          await this.reminders.createFor(userId, {
            message: req.title,
            dueAt: req.remindAt,
            email: false,
            status: 'pending',
            entityRef: { kind: 'todo', id: todo.id },
            createdAt: new Date().toISOString(),
          });
        }
        return {
          result: { ok: true, id: todo.id },
          summary: `Added to-do "${req.title}"`,
        };
      }
      case 'create_reminder': {
        const req = CreateReminderTool.parse(input);
        const r = await this.reminders.createFor(userId, {
          message: req.message,
          dueAt: req.dueAt,
          email: req.email,
          status: 'pending',
          createdAt: new Date().toISOString(),
        });
        return {
          result: { ok: true, id: r.id },
          summary: `Reminder set for ${req.dueAt.slice(0, 16).replace('T', ' ')}`,
        };
      }
      case 'track_media': {
        const req = TrackMediaRequest.parse(input);
        const tracked = await this.trackedMedia.track(userId, req);
        void this.releaseSync.syncFor([tracked]);
        return {
          result: { ok: true, id: tracked.id },
          summary: `Now tracking "${req.title}"`,
        };
      }
      case 'list_pursuits': {
        const list = await this.pursuits.list(userId);
        return {
          result: pursuitContextFor(list, today()) ?? [],
          summary: `Read ${list.filter((p) => p.status === 'active').length} active pursuit(s)`,
        };
      }
      case 'create_pursuit': {
        const req = CreatePursuitTool.parse(input);
        const p = await this.pursuits.create(userId, {
          title: req.title,
          kind: req.kind,
          nature: req.nature,
          progress: {
            unit: req.unit,
            current: req.current,
            total: req.total,
            minPerUnit: req.unit === 'hours' ? 60 : undefined,
          },
          targetDate: req.targetDate,
        });
        const endowed =
          req.current > 0 && req.total
            ? ` — already ${Math.round((req.current / req.total) * 100)}% there`
            : '';
        return {
          result: { ok: true, id: p.id },
          summary: `Created pursuit "${req.title}"${endowed}`,
        };
      }
      case 'log_pursuit_progress': {
        const req = LogPursuitProgressTool.parse(input);
        const p = await this.pursuits.logProgress(
          userId,
          req.pursuitId,
          {
            delta: req.delta,
            current: req.current,
            total: req.total,
            note: req.note,
          },
          'llm',
        );
        const pct =
          p.progress.total != null
            ? ` (${Math.round((p.progress.current / p.progress.total) * 100)}%)`
            : '';
        return {
          result: {
            ok: true,
            current: p.progress.current,
            total: p.progress.total,
            status: p.status,
          },
          summary:
            p.status === 'done'
              ? `"${p.title}" is finished — logged and celebrated`
              : `Logged progress on "${p.title}": ${p.progress.current}/${p.progress.total ?? '?'} ${p.progress.unit}${pct}`,
        };
      }
      case 'plan_finish_push': {
        const req = PlanFinishPushTool.parse(input);
        const res = await this.pursuits.planFinishPush(
          userId,
          req.pursuitId,
          { from: req.from, to: req.to, dailyMin: req.dailyMin },
          'llm',
        );
        const paused = res.pausedUids.length
          ? `; paused: ${res.pausedUids.join(', ')}`
          : '';
        return {
          result: res,
          summary: `Booked ~${res.perDayMin} min/day ${req.from}→${req.to}${paused}`,
          mutatedDate: req.from,
        };
      }
      case 'cancel_finish_push': {
        const req = CancelFinishPushTool.parse(input);
        await this.pursuits.cancelFinishPush(userId, req.pursuitId);
        return {
          result: { ok: true },
          summary: 'Cancelled the finish push — paused blocks are back',
          mutatedDate: today(),
        };
      }
      case 'set_quotas': {
        const req = SetQuotasTool.parse(input);
        const fresh = await this.profiles.get(userId);
        if (!fresh) throw new Error('No profile yet');
        const quotas = {
          weekAnchor: 'MO' as const,
          ...(fresh.quotas ?? {}),
          ...Object.fromEntries(
            Object.entries(req).filter(([, v]) => v !== undefined),
          ),
        };
        await this.profiles.save(userId, { ...fresh, quotas });
        const bits = [
          quotas.sleepMin != null &&
            `sleep ${Math.round(quotas.sleepMin / 6) / 10}h`,
          quotas.youTimeMin != null &&
            `you-time ${Math.round(quotas.youTimeMin / 6) / 10}h`,
          quotas.socialMin != null &&
            `social ${Math.round(quotas.socialMin / 6) / 10}h`,
          quotas.obligatedMaxMin != null &&
            `obligated ≤${Math.round(quotas.obligatedMaxMin / 6) / 10}h`,
        ].filter(Boolean);
        return {
          result: { ok: true, quotas },
          summary: `Quotas set: ${bits.join(', ') || `review day ${quotas.weekAnchor}`} (per cycle)`,
          mutatedDate: today(),
        };
      }
      case 'log_cycle_actuals': {
        const req = LogCycleActualsTool.parse(input);
        const saved = await this.plans.logCycleActuals(userId, {
          date: req.date ?? today(),
          ...(req.socialMin != null ? { socialMin: req.socialMin } : {}),
          ...(req.youTimeMin != null ? { youTimeMin: req.youTimeMin } : {}),
        });
        const bits = [
          saved.socialMin != null &&
            `social ${Math.round(saved.socialMin / 6) / 10}h`,
          saved.youTimeMin != null &&
            `you-time ${Math.round(saved.youTimeMin / 6) / 10}h`,
        ].filter(Boolean);
        return {
          result: { ok: true, actuals: saved },
          summary: `Logged for ${saved.date}: ${bits.join(', ')}`,
        };
      }
      case 'classify_game_amenity': {
        const req = ClassifyGameTool.parse(input);
        const res = await this.gameClassifier.classify(req.title);
        return {
          result: res,
          summary: `"${req.title}" → ${res.disposition}`,
        };
      }
      case 'recommend_feeds': {
        // Subscriptions live client-side now — no exclusion list server-side.
        const recs = recommendFeeds({
          interests: [
            ...profile.goals.flatMap((g) => [g.label, g.category]),
            ...profile.amenities.flatMap((a) => [a.label, ...a.tags]),
            'news',
          ],
          region: inferRegion(profile.location),
        }).slice(0, 8);
        return {
          result: recs.map((r) => ({
            title: r.title,
            url: r.url,
            blurb: r.blurb,
          })),
          summary: `Found ${recs.length} feed suggestion(s)`,
        };
      }
      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  }
}
