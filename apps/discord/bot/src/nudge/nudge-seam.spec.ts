// The seam: a real notification, published as the API publishes it, delivered
// as this bot delivers it — in one process.
//
// **Why this file exists at all.** The publisher (the API's `BusChatNudgeSink`)
// and the consumer (`NudgeService` next door) were built and reviewed on
// separate branches. Neither side's tests could see the other: the publisher's
// reviewers had no bot to deliver into, and the bot's reviewers had no sink to
// receive from, so every claim each side made ABOUT THE OTHER was an assertion
// written blind. Three of those claims are load-bearing and are checked here
// against the real code rather than against a comment:
//
//   1. the routing key this bot binds is the one the publisher emits;
//   2. the fields this bot reads all survive the publisher's narrowing, and the
//      fields the narrowing drops are genuinely gone from the wire;
//   3. the recipient-AND-tag dedupe key is correct for the collapse keys the
//      API actually builds — including the one that carries no user id at all.
//
// The publisher used below is the REAL `CommandsPublisher` from `@pendi/events`,
// not a stand-in, so the sealing it applies on the way out is the sealing under
// test. What is faked is exactly two things: the AMQP client (a broker is not a
// unit test's business) and Discord itself.
//
// The API's three gates — the `chatNudges` opt-in, the `billing` exclusion, and
// quiet hours against the link's own zone — are NOT re-tested here. They decide
// WHETHER a nudge is published and are covered where they live
// (`chat-nudge.sink.spec.ts`, and `chat-nudge.seam.spec.ts` beside it for the
// same end-to-end question from the API's side). This file starts one step
// later: given that a nudge WAS published, does this bot receive that exact
// thing and say the right words.

import { createHash } from 'node:crypto';
import { MemoryPendingActionStore } from '@pendi/bot-core';
import {
  CHAT_NUDGE_TTL_MS,
  chatNudgeKey,
  chatNudgeQueue,
  COMMANDS_EXCHANGE,
  CommandsPublisher,
  commandConsumerOptions,
  type ChatNudgeEnvelope,
} from '@pendi/events';
import type { DiscordBotConfig } from '../config/discord-bot.config';
import type { DiscordMessage } from '../render/renderer';
import type { BotRuntimeService } from '../runtime/bot-runtime.service';
import { type DmOutcome, type NudgeDm, NudgeService } from './nudge.service';

const SAM = '1111111111';
const ALEX = '2222222222';

/** A Pendi user id of the shape the API mints. Named so every leak assertion
 *  below reads as "this string must not appear", rather than as a magic value. */
const STEWARD = 'usr_7f3a91c2';
const JOINER = 'usr_b40e58da';

/** The AMQP client `CommandsPublisher` wraps, reduced to the one method it
 *  calls. Records what would have gone onto the wire. */
class CapturingClient {
  readonly emitted: { routingKey: string; payload: ChatNudgeEnvelope }[] = [];

  emit(routingKey: string, payload: ChatNudgeEnvelope) {
    this.emitted.push({ routingKey, payload });
    // `CommandsPublisher.publish` subscribes and swallows; anything with a
    // `subscribe` satisfies it.
    return { subscribe: () => undefined };
  }
}

class FakeDm implements NudgeDm {
  readonly sent: { to: string; message: DiscordMessage }[] = [];
  readonly outcomes = new Map<string, DmOutcome>();

  async send(to: string, message: DiscordMessage): Promise<DmOutcome> {
    const outcome = this.outcomes.get(to) ?? 'sent';
    if (outcome === 'sent') this.sent.push({ to, message });
    return outcome;
  }
}

function bot(dm: NudgeDm): NudgeService {
  return new NudgeService(
    { webOrigin: () => 'https://app.pendi.io' } as unknown as DiscordBotConfig,
    {
      store: new MemoryPendingActionStore(),
    } as unknown as BotRuntimeService,
    dm,
  );
}

/**
 * Publish through the real publisher and hand back what reached the wire.
 *
 * `data` is typed as the WIDE push bag on purpose — that is what the API's sink
 * passes, and the whole point of the sealing in `sendChatNudge` is that a caller
 * can hand it a bag full of `actorId` with the compiler's blessing.
 */
function publish(
  platformUserId: string,
  title: string,
  body: string,
  data: Record<string, unknown>,
): { routingKey: string; envelope: ChatNudgeEnvelope } {
  const client = new CapturingClient();
  new CommandsPublisher(client as never).sendChatNudge({
    platform: 'discord',
    platformUserId,
    title,
    body,
    data: data as never,
  });
  expect(client.emitted).toHaveLength(1);
  return {
    routingKey: client.emitted[0].routingKey,
    envelope: client.emitted[0].payload,
  };
}

/**
 * The push bag `media-comparisons.service.ts` builds when somebody joins a
 * watch-together — copied field for field from `pushJoined`.
 *
 * This one is the worst case on purpose. Its collapse key interpolates an
 * `actorId`, and the bag carries that same id as a field, so it is the notice
 * that would leak two Pendi user ids onto a third party's servers if the
 * narrowing or the digest were wrong.
 */
const JOINED_COLLAPSE_KEY = `media-comparison-joined-cmp_42-${JOINER}`;
const joinedPush = () => ({
  kind: 'comparison',
  actorId: JOINER,
  collapseKey: JOINED_COLLAPSE_KEY,
});

describe('seam — the wire the publisher emits is the wire this bot binds', () => {
  it('emits on the exact routing key the consumer decorator subscribes to', () => {
    // `NudgeConsumerController` is decorated `@EventPattern(chatNudgeKey('discord'))`.
    // Both sides call the same function, so the real assertion is that the
    // publisher derives its key from the envelope's platform and lands there.
    const { routingKey } = publish(SAM, 'Sam is watching', 'Along now.', {
      kind: 'comparison',
    });
    expect(routingKey).toBe(chatNudgeKey('discord'));
    expect(routingKey).toBe('chat.nudge.discord');
  });

  it('binds that key on a durable queue on the exchange the publisher uses', () => {
    // `main.ts` builds its consumer with exactly these three arguments.
    const opts = commandConsumerOptions(
      'amqp://localhost',
      chatNudgeQueue('discord'),
      CHAT_NUDGE_TTL_MS,
    );
    // The exchange is the meeting point: the publisher's client is created on
    // COMMANDS_EXCHANGE (`events.module.ts`), and a topic key only routes to a
    // queue bound on the SAME exchange. Different constants here would be a
    // publish that vanishes silently, since RabbitMQ discards an unroutable
    // message without a word.
    expect(opts.options?.exchange).toBe(COMMANDS_EXCHANGE);
    expect(opts.options?.exchangeType).toBe('topic');
    expect(opts.options?.queue).toBe('pendi.commands.chat-nudge.discord');
    // Durable and manually acked, or a redelivery is a lost DM rather than a
    // second one — the assumption `NudgeService`'s dedupe is built on.
    expect(opts.options?.queueOptions).toEqual({
      durable: true,
      messageTtl: CHAT_NUDGE_TTL_MS,
    });
    expect(opts.options?.noAck).toBe(false);
  });
});

describe('seam — what the narrowing drops never reaches Discord', () => {
  it('puts no Pendi user id on the wire for the notice that carries two', () => {
    const { envelope } = publish(
      SAM,
      'Alex is watching Severance with you',
      'You will see how far along they are now.',
      joinedPush(),
    );

    // The whole wire, as a broker would see it.
    const wire = JSON.stringify(envelope);
    expect(wire).not.toContain(JOINER);
    expect(wire).not.toContain(STEWARD);
    // The raw collapse key is the second door onto the same id, and closing
    // only the first would have been theatre.
    expect(wire).not.toContain(JOINED_COLLAPSE_KEY);
    expect(wire).not.toContain('collapseKey');
    expect(wire).not.toContain('actorId');
  });

  it('keeps exactly the four fields, and no fifth', () => {
    const { envelope } = publish(SAM, 'Deep Work', 'In 10 minutes.', {
      kind: 'planBlock',
      entityId: 'blk-1',
      date: '2026-08-12',
      collapseKey: 'plan-block:2026-08-12:blk-1',
      // Every field the narrowing is documented to drop, all at once.
      actorId: JOINER,
      conversationId: 'conv-1',
      circleId: 'circ-1',
      storyId: 'story-1',
      projectId: 'proj-1',
    });
    expect(Object.keys(envelope.data).sort()).toEqual([
      'collapseTag',
      'date',
      'entityId',
      'kind',
    ]);
    // Named individually as well as by the sort above: a future field added to
    // `PushNotificationData` should fail this test rather than ride along.
    for (const dropped of [
      'actorId',
      'conversationId',
      'circleId',
      'storyId',
      'projectId',
    ]) {
      expect(envelope.data).not.toHaveProperty(dropped);
    }
  });

  it('replaces the collapse key with a digest of it, not with the key', () => {
    const { envelope } = publish(SAM, 'Alex is watching', 'Along now.', {
      ...joinedPush(),
    });
    const expected = createHash('sha256')
      .update(JOINED_COLLAPSE_KEY)
      .digest('hex')
      .slice(0, 16);
    expect(envelope.data.collapseTag).toBe(expected);
    // 16 hex characters and nothing else — the shape `dedupeKey` relies on when
    // it says a slash cannot be spelled by either half of its key.
    expect(envelope.data.collapseTag).toMatch(/^[0-9a-f]{16}$/);
  });

  it('reads nothing on the consumer side that the publisher does not send', async () => {
    // The four fields the bot reads (`kind`, `entityId`, `date`, `collapseTag`)
    // are the four the narrowing keeps. This drives a real delivery off a real
    // publish to prove the bot needs no fifth to draw a complete message.
    const { envelope } = publish(
      SAM,
      'Deep Work starts in 10 minutes',
      'Your afternoon block is coming up.',
      {
        kind: 'planBlock',
        entityId: 'blk-1',
        date: '2026-08-12',
        actorId: JOINER,
      },
    );
    const dm = new FakeDm();
    await bot(dm).deliver(envelope);

    expect(dm.sent).toHaveLength(1);
    expect(dm.sent[0].to).toBe(SAM);
    expect(dm.sent[0].message.embeds[0].title).toBe(
      'Deep Work starts in 10 minutes',
    );
    // And the drawn message leaks nothing either — the deep link is built from
    // `entityId`, which is a block id and never a person.
    expect(JSON.stringify(dm.sent[0].message)).not.toContain(JOINER);
  });
});

describe('seam — the dedupe pairing, against the collapse keys the API builds', () => {
  /**
   * The notice that proves the pairing is not optional.
   *
   * `release-notifications.service.ts` keys on `media-releases:<date>` — one
   * string for the ENTIRE deployment on a given day, with no user id in it. Its
   * digest is therefore byte-identical for every recipient, so a bot that
   * remembered tags alone would DM whoever the queue handed over first and
   * silently swallow everybody else's.
   */
  it('delivers one deployment-wide tag to every recipient it addresses', async () => {
    const release = {
      kind: 'mediaRelease',
      collapseKey: 'media-releases:2026-08-12',
    };
    const toSam = publish(SAM, 'Severance is out', 'Season 3, today.', release);
    const toAlex = publish(
      ALEX,
      'Severance is out',
      'Season 3, today.',
      release,
    );

    // The premise: the two envelopes really do carry the same tag.
    expect(toAlex.envelope.data.collapseTag).toBe(
      toSam.envelope.data.collapseTag,
    );
    // And no entityId to tell them apart either — this notice has none at all.
    expect(toSam.envelope.data).not.toHaveProperty('entityId');

    const dm = new FakeDm();
    const svc = bot(dm);
    await svc.deliver(toSam.envelope);
    await svc.deliver(toAlex.envelope);

    expect(dm.sent.map((s) => s.to)).toEqual([SAM, ALEX]);
  });

  it('still collapses a redelivery of the same notice to the same person', async () => {
    // The other half of the pairing. At-least-once means the broker may hand
    // the same message over twice; the second one must not be a second DM.
    const { envelope } = publish(SAM, 'Alex is watching', 'Along now.', {
      ...joinedPush(),
    });
    const dm = new FakeDm();
    const svc = bot(dm);
    await svc.deliver(envelope);
    await svc.deliver(envelope);
    expect(dm.sent).toHaveLength(1);
  });

  it('does not collapse two different notices that reach one person', async () => {
    const dm = new FakeDm();
    const svc = bot(dm);
    await svc.deliver(
      publish(SAM, 'Alex is watching', 'Along now.', joinedPush()).envelope,
    );
    await svc.deliver(
      publish(SAM, 'Deep Work', 'In 10 minutes.', {
        kind: 'planBlock',
        entityId: 'blk-1',
        collapseKey: 'plan-block:2026-08-12:blk-1',
      }).envelope,
    );
    expect(dm.sent).toHaveLength(2);
  });

  it('never collapses a notice the publisher gave no collapse key', async () => {
    // `stories.service.ts` and the invite notices set none. Absent means
    // "nothing about this is repeatable", so the bot must not invent a dedupe.
    const dm = new FakeDm();
    const svc = bot(dm);
    const { envelope } = publish(SAM, 'Alex posted', 'Take a look.', {
      kind: 'story',
      actorId: JOINER,
    });
    expect(envelope.data).not.toHaveProperty('collapseTag');
    await svc.deliver(envelope);
    await svc.deliver(envelope);
    expect(dm.sent).toHaveLength(2);
  });
});

describe('seam — the unreachable backoff cannot outlive its own cause', () => {
  it('pauses one identity without touching another the same nudge went to', async () => {
    // The publisher fans one notice out per link, so two identities can be
    // mid-flight for one notification. A refusal from one must not silence the
    // other — the backoff is keyed by recipient, and this is the composition
    // that would expose it if it were keyed by tag.
    const release = {
      kind: 'mediaRelease',
      collapseKey: 'media-releases:2026-08-12',
    };
    const dm = new FakeDm();
    dm.outcomes.set(SAM, 'refused');
    const svc = bot(dm);

    await svc.deliver(
      publish(SAM, 'Severance is out', 'Today.', release).envelope,
    );
    await svc.deliver(
      publish(ALEX, 'Severance is out', 'Today.', release).envelope,
    );

    expect(dm.sent.map((s) => s.to)).toEqual([ALEX]);
  });
});
