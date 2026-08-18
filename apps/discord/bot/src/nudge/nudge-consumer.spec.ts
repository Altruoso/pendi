import 'reflect-metadata';
import type { RmqContext } from '@nestjs/microservices';
import { chatNudgeKey, type ChatNudgeEnvelope } from '@pendi/events';
import { NudgeConsumerController } from './nudge-consumer.controller';
import type { NudgeService } from './nudge.service';

/** Nest's own metadata key for `@EventPattern`. */
const PATTERN_METADATA = 'microservices:pattern';

const ENVELOPE: ChatNudgeEnvelope = {
  platform: 'discord',
  platformUserId: '1111111111',
  title: 'Deep Work starts in 10 minutes',
  body: 'Your afternoon block is coming up.',
  data: { kind: 'planBlock', entityId: 'blk-1' },
};

/** An `RmqContext` as far as this controller is concerned: a channel to ack on
 *  and a message to ack. No broker, no connection. */
function fakeCtx(
  opts: { channel?: unknown; ackThrows?: boolean; message?: unknown } = {},
) {
  const acked: unknown[] = [];
  const message = 'message' in opts ? opts.message : { fields: { tag: 1 } };
  const channel =
    'channel' in opts
      ? opts.channel
      : {
          ack(m: unknown) {
            if (opts.ackThrows) throw new Error('channel closed');
            acked.push(m);
          },
        };
  const ctx = {
    getChannelRef: () => channel,
    getMessage: () => message,
  } as unknown as RmqContext;
  return { ctx, acked, message };
}

function controllerThat(deliver: () => Promise<void>) {
  const calls: ChatNudgeEnvelope[] = [];
  const service = {
    async deliver(envelope: ChatNudgeEnvelope) {
      calls.push(envelope);
      await deliver();
    },
  } as unknown as NudgeService;
  return { controller: new NudgeConsumerController(service), calls };
}

const delivers = () => Promise.resolve();

describe('NudgeConsumerController — the binding', () => {
  it('binds the one key this adapter can answer', () => {
    // Binding a wildcard would fill a DURABLE queue with other platforms' DMs
    // and leave no good way to be rid of them.
    const pattern = Reflect.getMetadata(
      PATTERN_METADATA,
      NudgeConsumerController.prototype.handleNudge,
    );
    expect(pattern).toEqual([chatNudgeKey('discord')]);
    expect(chatNudgeKey('discord')).toBe('chat.nudge.discord');
  });
});

describe('NudgeConsumerController — acking on EVERY path', () => {
  // The failure being guarded: an unacked message raises nothing anywhere. The
  // channel's prefetch window fills, the broker stops delivering, and the
  // symptom is a bot that handled a few nudges and then went quiet.

  it('acks a nudge it delivered', async () => {
    const { controller } = controllerThat(delivers);
    const { ctx, acked, message } = fakeCtx();
    await controller.handleNudge(ENVELOPE, ctx);
    expect(acked).toEqual([message]);
  });

  it('acks a nudge it looked at and decided to do nothing about', async () => {
    // Every drop inside the service — no recipient, wrong platform, billing, a
    // collapsed repeat, an unreachable person — returns normally, and this is
    // the path all of them share.
    const { controller } = controllerThat(delivers);
    const { ctx, acked } = fakeCtx();
    await controller.handleNudge({ ...ENVELOPE, platformUserId: '' }, ctx);
    expect(acked).toHaveLength(1);
  });

  it('acks a nudge whose handling THREW', async () => {
    const { controller } = controllerThat(() =>
      Promise.reject(new Error('boom')),
    );
    const { ctx, acked } = fakeCtx();
    await controller.handleNudge(ENVELOPE, ctx);
    expect(acked).toHaveLength(1);
  });

  it('never lets that throw escape into the transport', async () => {
    const { controller } = controllerThat(() =>
      Promise.reject(new Error('boom')),
    );
    const { ctx } = fakeCtx();
    await expect(
      controller.handleNudge(ENVELOPE, ctx),
    ).resolves.toBeUndefined();
  });

  it('acks exactly once', async () => {
    const { controller } = controllerThat(delivers);
    const { ctx, acked } = fakeCtx();
    await controller.handleNudge(ENVELOPE, ctx);
    expect(acked).toHaveLength(1);
  });

  it('hands the envelope to the service untouched', async () => {
    const { controller, calls } = controllerThat(delivers);
    const { ctx } = fakeCtx();
    await controller.handleNudge(ENVELOPE, ctx);
    expect(calls).toEqual([ENVELOPE]);
  });
});

describe('NudgeConsumerController — when there is nothing to ack on', () => {
  it('survives a context with no channel', async () => {
    const { controller } = controllerThat(delivers);
    const { ctx } = fakeCtx({ channel: undefined });
    await expect(
      controller.handleNudge(ENVELOPE, ctx),
    ).resolves.toBeUndefined();
  });

  it('survives a channel that is not one', async () => {
    const { controller } = controllerThat(delivers);
    const { ctx } = fakeCtx({ channel: {} });
    await expect(
      controller.handleNudge(ENVELOPE, ctx),
    ).resolves.toBeUndefined();
  });

  it('survives a message that is missing', async () => {
    const { controller } = controllerThat(delivers);
    const { ctx, acked } = fakeCtx({ message: undefined });
    await expect(
      controller.handleNudge(ENVELOPE, ctx),
    ).resolves.toBeUndefined();
    expect(acked).toHaveLength(0);
  });

  it('survives an ack that throws, rather than replacing the real error', async () => {
    const { controller } = controllerThat(() =>
      Promise.reject(new Error('boom')),
    );
    const { ctx } = fakeCtx({ ackThrows: true });
    await expect(
      controller.handleNudge(ENVELOPE, ctx),
    ).resolves.toBeUndefined();
  });
});
