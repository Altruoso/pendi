import { MemoryPendingActionStore } from '@pendi/bot-core';
import type { ChatNudgeEnvelope } from '@pendi/events';
import type { DiscordBotConfig } from '../config/discord-bot.config';
import type { DiscordMessage } from '../render/renderer';
import type { BotRuntimeService } from '../runtime/bot-runtime.service';
import { type DmOutcome, type NudgeDm, NudgeService } from './nudge.service';

const SAM = '1111111111';
const ALEX = '2222222222';

class FakeDm implements NudgeDm {
  readonly sent: { to: string; message: DiscordMessage }[] = [];
  /** What Discord answers. Keyed by recipient so one person can be unreachable
   *  while another is not. */
  readonly outcomes = new Map<string, DmOutcome>();
  throws: Error | null = null;

  async send(to: string, message: DiscordMessage): Promise<DmOutcome> {
    if (this.throws) throw this.throws;
    const outcome = this.outcomes.get(to) ?? 'sent';
    if (outcome === 'sent') this.sent.push({ to, message });
    return outcome;
  }

  get recipients(): string[] {
    return this.sent.map((s) => s.to);
  }
}

function build(dm: NudgeDm) {
  const config = {
    webOrigin: () => 'https://app.pendi.io',
  } as unknown as DiscordBotConfig;
  const runtimes = {
    store: new MemoryPendingActionStore(),
  } as unknown as BotRuntimeService;
  return new NudgeService(config, runtimes, dm);
}

function nudge(over: Partial<ChatNudgeEnvelope> = {}): ChatNudgeEnvelope {
  return {
    platform: 'discord',
    platformUserId: SAM,
    title: 'Deep Work starts in 10 minutes',
    body: 'Your afternoon block is coming up.',
    data: { kind: 'planBlock', entityId: 'blk-1', date: '2026-08-12' },
    ...over,
  };
}

describe('NudgeService — delivering', () => {
  it('turns a nudge into one DM to the addressed identity', async () => {
    const dm = new FakeDm();
    await build(dm).deliver(nudge());
    expect(dm.sent).toHaveLength(1);
    expect(dm.sent[0].to).toBe(SAM);
    expect(dm.sent[0].message.embeds[0].title).toBe(
      'Deep Work starts in 10 minutes',
    );
  });

  it('needs no session, no token and no Pendi user id to do it', async () => {
    // Built with neither a broker nor a link resolution in sight — the proof is
    // that this test can construct the service at all.
    const dm = new FakeDm();
    await expect(build(dm).deliver(nudge())).resolves.toBeUndefined();
    expect(dm.sent).toHaveLength(1);
  });
});

describe('NudgeService — what it refuses to say', () => {
  it('drops a nudge with no recipient', async () => {
    const dm = new FakeDm();
    await build(dm).deliver(nudge({ platformUserId: '  ' }));
    expect(dm.sent).toHaveLength(0);
  });

  it('drops a nudge addressed to another platform', async () => {
    const dm = new FakeDm();
    await build(dm).deliver(
      nudge({ platform: 'slack' as ChatNudgeEnvelope['platform'] }),
    );
    expect(dm.sent).toHaveLength(0);
  });

  it('drops a billing nudge even though the API already excludes it', async () => {
    // The second latch on the one category with no opt-out. It can only fire if
    // CHAT_NUDGE_EXCLUDED was bypassed, and what it prevents is a
    // subscription-charge DM nobody can switch off.
    const dm = new FakeDm();
    await build(dm).deliver(nudge({ data: { kind: 'billing' } }));
    expect(dm.sent).toHaveLength(0);
  });

  it('drops a nudge carrying no words at all', async () => {
    const dm = new FakeDm();
    await build(dm).deliver(nudge({ title: '', body: '   ' }));
    expect(dm.sent).toHaveLength(0);
  });

  it('still delivers when only one of title or body is present', async () => {
    const dm = new FakeDm();
    await build(dm).deliver(nudge({ title: '', body: 'Frieren ep 12 aired.' }));
    expect(dm.sent).toHaveLength(1);
  });
});

describe('NudgeService — collapsing a repeat', () => {
  const tagged = (tag: string, to = SAM) =>
    nudge({
      platformUserId: to,
      data: { kind: 'mediaRelease', collapseTag: tag },
    });

  it('says the same notification once', async () => {
    const dm = new FakeDm();
    const service = build(dm);
    await service.deliver(tagged('abc123'));
    await service.deliver(tagged('abc123'));
    expect(dm.sent).toHaveLength(1);
  });

  it('says a different notification', async () => {
    const dm = new FakeDm();
    const service = build(dm);
    await service.deliver(tagged('abc123'));
    await service.deliver(tagged('def456'));
    expect(dm.sent).toHaveLength(2);
  });

  it('does not collapse a repeat the sender never marked', async () => {
    // No collapse key means nothing about this notice is repeatable, and the
    // adapter must not invent a dedupe of its own.
    const dm = new FakeDm();
    const service = build(dm);
    await service.deliver(nudge({ data: { kind: 'planBlock' } }));
    await service.deliver(nudge({ data: { kind: 'planBlock' } }));
    expect(dm.sent).toHaveLength(2);
  });

  it('never lets one recipient tag mute a different recipient', async () => {
    // The defect this guards is real and silent: the media-release notice keys
    // on `media-releases:<date>`, one string for the whole deployment, so its
    // digest is IDENTICAL for every recipient. A set keyed on the tag alone
    // would send to whoever the queue handed over first and drop everybody
    // else, with nothing above debug to show for it.
    const dm = new FakeDm();
    const service = build(dm);
    await service.deliver(tagged('shared-tag', SAM));
    await service.deliver(tagged('shared-tag', ALEX));
    expect(dm.recipients).toEqual([SAM, ALEX]);
  });
});

describe('NudgeService — when a person cannot be reached', () => {
  it('stops trying that person for a while after a refusal', async () => {
    const dm = new FakeDm();
    dm.outcomes.set(SAM, 'refused');
    const service = build(dm);
    await service.deliver(nudge());
    await service.deliver(nudge({ data: { kind: 'reminder' } }));
    // One attempt, not two: the second was suppressed before any REST call.
    expect(dm.sent).toHaveLength(0);
    dm.outcomes.delete(SAM);
    await service.deliver(nudge({ data: { kind: 'story' } }));
    expect(dm.sent).toHaveLength(0);
  });

  it('does the same for a snowflake Discord has never heard of', async () => {
    const dm = new FakeDm();
    dm.outcomes.set(SAM, 'unknownUser');
    const service = build(dm);
    await service.deliver(nudge());
    await service.deliver(nudge({ data: { kind: 'story' } }));
    expect(dm.sent).toHaveLength(0);
  });

  it('mutes only the person who refused, never the queue', async () => {
    const dm = new FakeDm();
    dm.outcomes.set(SAM, 'refused');
    const service = build(dm);
    await service.deliver(nudge({ platformUserId: SAM }));
    await service.deliver(nudge({ platformUserId: ALEX }));
    expect(dm.recipients).toEqual([ALEX]);
  });

  it('does not spend a collapse tag on somebody it never tried', async () => {
    // Suppression is checked BEFORE the tag is recorded, so a tag skipped for an
    // unreachable person is still available to the person who can be reached.
    const dm = new FakeDm();
    dm.outcomes.set(SAM, 'refused');
    const service = build(dm);
    await service.deliver(
      nudge({ platformUserId: SAM, data: { kind: 'story', collapseTag: 't' } }),
    );
    await service.deliver(
      nudge({ platformUserId: SAM, data: { kind: 'story', collapseTag: 't' } }),
    );
    await service.deliver(
      nudge({
        platformUserId: ALEX,
        data: { kind: 'story', collapseTag: 't' },
      }),
    );
    expect(dm.recipients).toEqual([ALEX]);
  });

  it('gives the collapse tag back when the send fails transiently', async () => {
    // The bug this guards: `messages.service.ts` sets a conversation's collapse
    // key to the conversation id, so two DMs in one chat share a tag. Nudge one
    // claims the tag and then hits a 429; nudge two a minute later would be
    // dropped by the claim before any REST call, and the person hears nothing
    // at all about either message though Discord had already recovered.
    const dm = new FakeDm();
    const service = build(dm);
    const tagged = () =>
      nudge({ data: { kind: 'message', collapseTag: 'convo-digest' } });

    dm.throws = new Error('429 rate limited');
    await service.deliver(tagged());
    expect(dm.sent).toHaveLength(0);

    dm.throws = null;
    await service.deliver(tagged());
    expect(dm.sent).toHaveLength(1);
  });

  it('gives the tag back when the message could not even be drawn', async () => {
    // ONE service across both deliveries, and a failure that clears. `delivered`
    // is per-instance, so asserting against a second, freshly built service
    // proves nothing at all — its set was empty either way, and the test passed
    // just as happily with the release deleted.
    const dm = new FakeDm();
    let attempts = 0;
    const config = {
      webOrigin: () => {
        attempts += 1;
        if (attempts === 1) throw new Error('no origin');
        return 'https://app.pendi.io';
      },
    } as unknown as DiscordBotConfig;
    const runtimes = {
      store: new MemoryPendingActionStore(),
    } as unknown as BotRuntimeService;
    const service = new NudgeService(config, runtimes, dm);
    const tagged = () =>
      nudge({ data: { kind: 'message', collapseTag: 'tag' } });

    await service.deliver(tagged());
    expect(dm.sent).toHaveLength(0);

    // The same service, whose claim from the failed draw must have been given
    // back — otherwise this notice is suppressed forever by an attempt that
    // never reached Discord.
    await service.deliver(tagged());
    expect(dm.sent).toHaveLength(1);
  });

  it('does not retry a refused person inside the pause', async () => {
    // Named for what it actually asserts. It does NOT prove the collapse tag is
    // kept on a final answer: `undeliverable` is checked first and outlives the
    // dedupe window six times over, so the pause short-circuits this before the
    // tag is ever consulted. Keeping the claim there is legibility, not effect.
    const dm = new FakeDm();
    dm.outcomes.set(SAM, 'refused');
    const service = build(dm);
    await service.deliver(
      nudge({ data: { kind: 'message', collapseTag: 'tag' } }),
    );
    dm.outcomes.delete(SAM);
    await service.deliver(
      nudge({ data: { kind: 'message', collapseTag: 'tag' } }),
    );
    expect(dm.sent).toHaveLength(0);
  });

  it('does not remember a transient failure — the next nudge tries again', async () => {
    const dm = new FakeDm();
    dm.throws = new Error('socket hang up');
    const service = build(dm);
    await expect(service.deliver(nudge())).resolves.toBeUndefined();
    dm.throws = null;
    await service.deliver(nudge({ data: { kind: 'story' } }));
    expect(dm.sent).toHaveLength(1);
  });

  it('never throws out of `deliver`, whatever Discord does', async () => {
    const dm = new FakeDm();
    dm.throws = new Error('rate limited');
    await expect(build(dm).deliver(nudge())).resolves.toBeUndefined();
  });
});
