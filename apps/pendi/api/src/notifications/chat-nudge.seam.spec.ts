// The publisher's half of the seam: a real notification, through the real
// notifier, the real sink, and the REAL `CommandsPublisher`.
//
// **What this adds over `chat-nudge.sink.spec.ts` next door.** That file proves
// the three gates by handing `BusChatNudgeSink` a stand-in for the publisher —
// `{ sendChatNudge }`, recording envelopes. So it checks what the sink INTENDED
// to publish, and by construction cannot check what the publisher then does with
// it. That matters, because `CommandsPublisher.sendChatNudge` re-seals the bag
// through `toChatNudgeData` and derives the routing key itself: the last two
// steps before the wire are exactly the two no sink test can see.
//
// The other half of this seam lives in the bot
// (`apps/discord/bot/src/nudge/nudge-seam.spec.ts`) and starts where this one
// ends — the same publisher, the same envelope, delivered. Between them the loop
// is closed: nothing here asserts a shape the consumer merely hopes for, and
// nothing there consumes a shape the publisher merely promises.
//
// The AMQP client is the only fake. Everything upstream of it is production code.

import { createHash } from 'node:crypto';
import {
  chatNudgeKey,
  CommandsPublisher,
  type ChatNudgeEnvelope,
} from '@pendi/events';
import type { IntegrationLink } from '@pendi/types';
import { BusChatNudgeSink } from './chat-nudge.sink';
import { NotificationsService } from './notifications.service';
import type { PushPayload } from './senders/sender';

/** A Pendi user id, and the id of the person who joined their watch-together.
 *  Both must be absent from every byte that leaves this process. */
const STEWARD = 'usr_7f3a91c2';
const JOINER = 'usr_b40e58da';

/** The `pushJoined` notice from `media-comparisons.service.ts`, verbatim — and
 *  it has to STAY verbatim, which is why the kind and the `entityId` below moved
 *  when that publisher did. Its collapse key interpolates an actor id and its
 *  data bag carries the same id, which makes it the strictest notice the
 *  narrowing has to survive; now that it also carries an `entityId`, it exercises
 *  the case where something legitimately DOES survive alongside the ids that must
 *  not. A fixture that quietly kept the old shape would go on proving the
 *  narrowing against a payload nobody sends. */
const COMPARISON_ID = 'cmp_42';
const JOINED_COLLAPSE_KEY = `media-comparison-joined-${COMPARISON_ID}-${JOINER}`;
const joinedPayload: PushPayload = {
  title: 'Alex is watching Severance with you',
  body: 'You will see how far along they are now.',
  data: {
    kind: 'mediaComparison',
    actorId: JOINER,
    entityId: COMPARISON_ID,
    collapseKey: JOINED_COLLAPSE_KEY,
  },
};

const link = (over: Partial<IntegrationLink> = {}): IntegrationLink => ({
  id: 'l1',
  platform: 'discord',
  platformUserId: '9001',
  createdAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

/** The AMQP client the real publisher wraps, recording what reached the wire. */
class CapturingClient {
  readonly emitted: { routingKey: string; payload: ChatNudgeEnvelope }[] = [];
  emit(routingKey: string, payload: ChatNudgeEnvelope) {
    this.emitted.push({ routingKey, payload });
    return { subscribe: () => undefined };
  }
}

/**
 * The whole path, assembled from production classes: notifier → sink →
 * publisher → (captured) wire.
 */
function pipeline(opts: {
  links?: Record<string, IntegrationLink[]>;
  prefs?: Record<string, Record<string, boolean>>;
  quiet?: Record<string, { enabled: boolean; from: string; to: string }>;
  /** Device tokens. Empty by default — the device-less person is the one this
   *  channel exists for, and the default should be them. */
  tokens?: unknown[];
}) {
  const client = new CapturingClient();
  const commands = new CommandsPublisher(client as never);

  const links = {
    listForUsers: jest.fn(async (ids: string[]) => {
      const out = new Map<string, IntegrationLink[]>();
      for (const id of ids) {
        const rows = opts.links?.[id];
        if (rows?.length) out.set(id, rows);
      }
      return out;
    }),
  };
  const notifications = {
    getPrefsForUsers: jest.fn(
      async (ids: string[]) =>
        new Map(
          ids.flatMap((id) =>
            opts.prefs?.[id] ? [[id, opts.prefs[id]] as const] : [],
          ),
        ),
    ),
    getQuietHours: jest.fn(async (id: string) => opts.quiet?.[id] ?? null),
    getPrefs: jest.fn(async () => null),
    append: jest.fn(async () => undefined),
    appendOnce: jest.fn(async () => undefined),
  };
  const profiles = { get: jest.fn(async () => null) };
  const deviceTokens = {
    listForUsers: jest.fn(async () => opts.tokens ?? []),
    timezonesForUsers: jest.fn(async () => new Map<string, string>()),
    remove: jest.fn(async () => undefined),
  };

  const sink = new BusChatNudgeSink(
    links as never,
    commands,
    notifications as never,
    profiles as never,
  );
  const svc = new NotificationsService(
    deviceTokens as never,
    notifications as never,
    { transport: 'fcm', enabled: false, send: jest.fn() } as never,
    { transport: 'apns', enabled: false, send: jest.fn() } as never,
    { transport: 'webpush', enabled: false, send: jest.fn() } as never,
    sink,
  );
  return { svc, client, notifications };
}

describe('seam — a real notification reaches the wire the bot binds', () => {
  it('publishes on the routing key the Discord consumer subscribes to', async () => {
    const p = pipeline({
      prefs: { [STEWARD]: { chatNudges: true } },
      links: { [STEWARD]: [link()] },
    });
    const out = await p.svc.notifyUsers(
      [STEWARD],
      joinedPayload,
      'comparisons',
    );

    expect(p.client.emitted).toHaveLength(1);
    // The bot's `@EventPattern(chatNudgeKey('discord'))`, reached from a real
    // `notifyUsers` call and nothing hand-built in between.
    expect(p.client.emitted[0].routingKey).toBe(chatNudgeKey('discord'));
    expect(p.client.emitted[0].routingKey).toBe('chat.nudge.discord');
    expect(out.nudged).toBe(1);
    // Nobody has a device: this person hears it ONLY because of this channel.
    expect(out.delivered).toBe(0);
  });

  it('carries no Pendi user id, through the publisher as well as the sink', async () => {
    const p = pipeline({
      prefs: { [STEWARD]: { chatNudges: true } },
      links: { [STEWARD]: [link()] },
    });
    await p.svc.notifyUsers([STEWARD], joinedPayload, 'comparisons');

    const wire = JSON.stringify(p.client.emitted[0].payload);
    // The recipient's own id, the actor's id, and the collapse key that spells
    // the actor's id out a second time.
    expect(wire).not.toContain(STEWARD);
    expect(wire).not.toContain(JOINER);
    expect(wire).not.toContain(JOINED_COLLAPSE_KEY);
    expect(wire).not.toContain('actorId');
    expect(wire).not.toContain('collapseKey');

    // What DID survive: three of the four allowed fields. The `entityId` is the
    // COMPARISON's id — not a person's — so it is exactly what the narrowing is
    // meant to let through, and it is what gives the nudge a working door on
    // `/social/watch/<id>`. No `date`, and the narrowing copies only what is
    // present rather than filling blanks.
    //
    // Asserted as the whole key set rather than field by field: this is the test
    // that would notice a fifth field appearing, which is the only way a new id
    // reaches the wire without anybody deciding it should.
    const { data } = p.client.emitted[0].payload;
    expect(Object.keys(data).sort()).toEqual([
      'collapseTag',
      'entityId',
      'kind',
    ]);
    expect(data.entityId).toBe(COMPARISON_ID);
    expect(data.collapseTag).toBe(
      createHash('sha256')
        .update(JOINED_COLLAPSE_KEY)
        .digest('hex')
        .slice(0, 16),
    );
  });

  it('addresses the platform identity and never the account behind it', async () => {
    const p = pipeline({
      prefs: { [STEWARD]: { chatNudges: true } },
      links: { [STEWARD]: [link({ platformUserId: '1111111111' })] },
    });
    await p.svc.notifyUsers([STEWARD], joinedPayload, 'comparisons');

    const envelope = p.client.emitted[0].payload;
    expect(envelope.platformUserId).toBe('1111111111');
    expect(envelope.platform).toBe('discord');
    // The words are the notice's own, unrewritten — the adapter adds a door and
    // a verb, never a sentence.
    expect(envelope.title).toBe(joinedPayload.title);
    expect(envelope.body).toBe(joinedPayload.body);
  });
});

describe('seam — quiet hours holds a link without holding the person', () => {
  // 03:00 UTC: 04:00 in Berlin (inside a 22:00–07:00 window) and 20:00 the
  // previous evening in Denver (outside it).
  const at0300Z = Date.parse('2026-03-10T03:00:00Z');
  const nightly = { enabled: true, from: '22:00', to: '07:00' };
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(at0300Z);
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('puts exactly one nudge on the wire for two links in two zones', async () => {
    // One person, two connected accounts approved from browsers in different
    // places, one of them in the middle of their night. The device path has a
    // single zone per user and could never express this. Proven here through
    // the real publisher, so the count is envelopes that reached the wire —
    // not envelopes a stand-in was handed.
    const p = pipeline({
      prefs: { [STEWARD]: { chatNudges: true } },
      links: {
        [STEWARD]: [
          link({
            id: 'a',
            platformUserId: 'berlin',
            timezone: 'Europe/Berlin',
          }),
          link({
            id: 'b',
            platformUserId: 'denver',
            timezone: 'America/Denver',
          }),
        ],
      },
      quiet: { [STEWARD]: nightly },
    });
    const out = await p.svc.notifyUsers(
      [STEWARD],
      {
        title: 'Alex replied',
        body: 'Take a look.',
        data: { kind: 'message' },
      },
      'messages',
    );

    expect(p.client.emitted).toHaveLength(1);
    expect(p.client.emitted[0].payload.platformUserId).toBe('denver');
    expect(out.nudged).toBe(1);
  });

  it('still writes the inbox row for the link it held', async () => {
    // The hold is on the BUZZ, never the record. A person whose only link is
    // asleep must still find the notice waiting in the morning, or the channel
    // would be losing notifications rather than deferring them.
    const p = pipeline({
      prefs: { [STEWARD]: { chatNudges: true } },
      links: {
        [STEWARD]: [link({ timezone: 'Europe/Berlin' })],
      },
      quiet: { [STEWARD]: nightly },
    });
    const out = await p.svc.notifyUsers(
      [STEWARD],
      {
        title: 'Alex replied',
        body: 'Take a look.',
        data: { kind: 'message' },
      },
      'messages',
    );

    expect(p.client.emitted).toHaveLength(0);
    expect(out.nudged).toBe(0);
    // Written before any publish was even considered.
    expect(p.notifications.append).toHaveBeenCalledTimes(1);
  });
});

describe('seam — the batched link read the sink depends on', () => {
  it('asks for every allowed recipient in one call', async () => {
    // `listForUsers` chunks its audience at 32 ids because the query planner
    // abandons the index past that. The sink must therefore hand it the whole
    // audience and let it chunk — a caller that looped per user would defeat
    // the measurement the chunking was built on.
    const audience = Array.from({ length: 40 }, (_, i) => `usr_${i}`);
    const p = pipeline({
      prefs: Object.fromEntries(
        audience.map((id) => [id, { chatNudges: true }]),
      ),
      links: { [audience[0]]: [link()] },
    });
    await p.svc.notifyUsers(audience, joinedPayload, 'comparisons');

    const links = (
      p.svc as unknown as {
        chat: { links: { listForUsers: jest.Mock } };
      }
    ).chat.links;
    expect(links.listForUsers).toHaveBeenCalledTimes(1);
    expect(links.listForUsers.mock.calls[0][0]).toHaveLength(40);
  });
});
