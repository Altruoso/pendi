import type Anthropic from '@anthropic-ai/sdk';
import { recommendFeeds, inferRegion } from '@pendi/presets';
import {
  TrackMediaRequest,
  type HealthSnapshot,
  type OnboardingProfile,
} from '@pendi/types';
import { z } from 'zod';
import { sleepNeedMin } from '@pendi/engine';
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
  days: z
    .array(z.enum(['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']))
    .optional(),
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
      "Move (and optionally resize) one block on ONE date — e.g. push wind-down after a late class, shift reading to 21:00. Use the uid from get_day_plan. This changes that day only; for every-day changes use update_recurring_block.",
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
          enum: ['anime', 'manga', 'movie', 'tv', 'game', 'book', 'webtoon', 'fiction'],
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
        const bed = (h * 60 + m - sleepNeedMin(profile.age) + 1440) % 1440;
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
            x.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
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
          result: recs.map((r) => ({ title: r.title, url: r.url, blurb: r.blurb })),
          summary: `Found ${recs.length} feed suggestion(s)`,
        };
      }
      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  }
}
