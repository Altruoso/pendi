// The premise under test: the container serving the confirm runs UTC while the
// person confirming does not. Set before anything in this file reads a clock.
process.env.TZ = 'UTC';

import { BadRequestException } from '@nestjs/common';
import type { Response } from 'express';
import type { ChatStreamEvent, ClientClock } from '@pendi/types';
import { ChatController } from './chat.controller';
import { ChatService } from './chat.service';

/**
 * A preview card and its Confirm are two requests against the same UTC server,
 * and only the caller knows what day it is where the user is. These drive the
 * real controller, the real ChatService and the real `log_tracker` against a
 * scripted model, so the day the card SHOWS and the day the confirm WRITES are
 * both observed rather than asserted about.
 */

/** 01:00 the next morning in Kolkata — the window where the two disagree. */
const NOW = Date.parse('2026-09-08T19:30:00.000Z');
const SERVER_DAY = '2026-09-08';
const USER_DAY = '2026-09-09';

const IST: ClientClock = {
  localTime: '2026-09-09 01:00',
  weekday: 'Wednesday',
  timezone: 'Asia/Kolkata',
};

const TRACKER = {
  id: 't1',
  name: 'Water',
  unit: 'glasses',
  source: 'manual',
  data: { counts: {} as Record<string, number> },
};

const PROFILE = {
  name: 'Sam',
  age: 30,
  wake: '07:00',
  sleep: '23:00',
  amenities: [],
  commitments: [],
  goals: [],
  // No timezone: the server holds nothing about where this user is, so the
  // request's own clock is the only thing that can name their day.
  location: { label: 'Home' } as { label: string; timezone?: string },
  essentials: {},
};

const LOG_INPUT = { name: 'Water', delta: 1 };

interface ScriptedMessage {
  content: Array<
    | { type: 'text'; text: string }
    | { type: 'tool_use'; id: string; name: string; input: unknown }
  >;
  usage: { input_tokens: number; output_tokens: number };
}

/** `client.messages.stream`, dequeuing one scripted message per model call. */
function scriptedClient(queue: ScriptedMessage[]) {
  return {
    messages: {
      stream: () => {
        const msg = queue.shift();
        const text = (msg?.content ?? [])
          .filter((b): b is { type: 'text'; text: string } => b.type === 'text')
          .map((b) => b.text)
          .join('');
        return {
          on: (event: string, cb: (delta: string) => void) => {
            if (event === 'text' && text) cb(text);
          },
          finalMessage: async () => msg,
        };
      },
    },
  };
}

function build(profile: typeof PROFILE = PROFILE) {
  const logged: Array<{ id: string; date?: string }> = [];
  const trackers = {
    list: async () => [TRACKER],
    log: async (
      _userId: string,
      id: string,
      req: { delta: number; date?: string },
    ) => {
      logged.push({ id, date: req.date });
      return { date: req.date, value: req.delta };
    },
  };
  const client = scriptedClient([
    {
      content: [
        { type: 'tool_use', id: 'tu_1', name: 'log_tracker', input: LOG_INPUT },
      ],
      usage: { input_tokens: 0, output_tokens: 0 },
    },
    {
      content: [{ type: 'text', text: 'Want me to log that?' }],
      usage: { input_tokens: 0, output_tokens: 0 },
    },
  ]);
  const empty = { list: async () => [], listByUser: async () => [] };
  const deps = [
    { get: () => undefined },
    {
      isAvailable: () => true,
      route: async () => ({ provider: 'anthropic', model: 'test-model' }),
      agentClient: () => client,
      recordUsage: () => {},
    },
    {},
    { get: async () => profile },
    {
      history: async () => [],
      append: async () => {},
      settlePreview: async () => true,
      settlePickerItem: async () => {},
    },
    { forUser: async () => [] },
    empty,
    { generateForDate: async () => null },
    {},
    {},
    {},
    {},
    empty,
    { get: async () => null },
    empty,
    {},
    {},
    empty,
    { list: async () => [], listSteps: async () => [] },
    {},
    trackers,
    {},
  ] as unknown as ConstructorParameters<typeof ChatService>;
  const service = new ChatService(...deps);
  const controller = new ChatController(service, deps[4], deps[2], {} as never);
  return { controller, service, logged };
}

/** Collects the SSE frames `streamTurn` writes. */
function sseSink() {
  const events: ChatStreamEvent[] = [];
  const res = {
    setHeader: () => {},
    flushHeaders: () => {},
    end: () => {},
    write: (frame: string) => {
      const [head, body] = frame.split('\n');
      events.push({
        type: head.slice('event: '.length),
        ...JSON.parse(body.slice('data: '.length)),
      } as ChatStreamEvent);
      return true;
    },
  } as unknown as Response;
  return { res, events };
}

function previewDay(events: ChatStreamEvent[]): string | undefined {
  const ev = events.find(
    (e) => e.type === 'tool_result' && e.name === 'log_tracker',
  );
  const card = ev && 'card' in ev ? ev.card : undefined;
  return card?.kind === 'preview'
    ? card.fields.find((f) => f.label === 'Day')?.value
    : undefined;
}

beforeEach(() => {
  jest.useFakeTimers({
    now: NOW,
    doNotFake: [
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'setImmediate',
      'clearImmediate',
      'queueMicrotask',
      'nextTick',
      'performance',
      'hrtime',
    ],
  });
});
afterEach(() => jest.useRealTimers());

describe('confirming a card writes the day the card showed', () => {
  it('resolves one day across the preview and the confirm', async () => {
    expect(new Date().toISOString().slice(0, 10)).toBe(SERVER_DAY);
    const { controller, service, logged } = build();
    const { res, events } = sseSink();

    await service.streamTurn('u1', 'one more glass', res, IST);
    const shown = previewDay(events);

    await controller.commit(
      {
        tool: 'log_tracker',
        input: { ...LOG_INPUT, confirm: true },
        client: IST,
      },
      'u1',
    );

    expect(shown).toBe(USER_DAY);
    expect(logged).toEqual([{ id: 't1', date: shown }]);
  });

  it('falls back to the zone it holds when a caller sends no clock', async () => {
    // What an older app does. The person is still in Kolkata; the server knows
    // it from their profile even though nothing about this request says so.
    const { controller, logged } = build({
      ...PROFILE,
      location: { label: 'Home', timezone: 'Asia/Kolkata' },
    });

    await controller.commit(
      { tool: 'log_tracker', input: { ...LOG_INPUT, confirm: true } },
      'u1',
    );

    expect(logged).toEqual([{ id: 't1', date: USER_DAY }]);
  });

  it('rejects a malformed clock like any other malformed input', async () => {
    const { controller } = build();

    await expect(
      controller.commit(
        {
          tool: 'log_tracker',
          input: LOG_INPUT,
          client: { localTime: '2026-09-09 01:00', weekday: 'Wednesday' },
        },
        'u1',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
