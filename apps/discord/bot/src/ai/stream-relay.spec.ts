import { MemoryPendingActionStore } from '@pendi/bot-core';
import { capabilitiesFor, type DiscordMessage } from '../render/renderer';
import {
  EDIT_INTERVAL_MS,
  ROLLOVER_LIMIT,
  StreamRelay,
  type RelayTarget,
} from './stream-relay.service';

class RecordingTarget implements RelayTarget {
  readonly calls: {
    verb: 'edit' | 'continueWith' | 'send';
    message: DiscordMessage;
  }[] = [];

  async edit(message: DiscordMessage): Promise<void> {
    this.calls.push({ verb: 'edit', message });
  }
  async continueWith(message: DiscordMessage): Promise<void> {
    this.calls.push({ verb: 'continueWith', message });
  }
  async send(message: DiscordMessage): Promise<void> {
    this.calls.push({ verb: 'send', message });
  }

  contents(verb?: 'edit' | 'continueWith' | 'send'): string[] {
    return this.calls
      .filter((c) => !verb || c.verb === verb)
      .map((c) => c.message.content);
  }
}

function build(target: RecordingTarget, clock: { ms: number }) {
  return new StreamRelay({
    target,
    caps: capabilitiesFor(true),
    store: new MemoryPendingActionStore(),
    now: () => clock.ms,
  });
}

describe('StreamRelay — the rate guard', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('sends the first frame straight away', async () => {
    const target = new RecordingTarget();
    const clock = { ms: 0 };
    const relay = build(target, clock);

    await relay.update({ text: 'Thinking…' });
    await relay.finish({ text: 'Thinking…' });

    expect(target.contents('edit')[0]).toBe('Thinking…');
  });

  it('coalesces frames inside the interval rather than queueing them', async () => {
    const target = new RecordingTarget();
    const clock = { ms: 0 };
    const relay = build(target, clock);

    await relay.update({ text: 'one' }); // t=0 → goes now
    clock.ms = 200;
    await relay.update({ text: 'two' }); // held
    clock.ms = 400;
    await relay.update({ text: 'three' }); // supersedes "two"
    clock.ms = 600;
    await relay.finish({ text: 'final' });

    // "two" and "three" were never sent: each frame is a complete rendering, so
    // a superseded one is not a loss.
    expect(target.contents('edit')).toEqual(['one', 'final']);
  });

  it('flushes a held frame when the interval elapses', async () => {
    const target = new RecordingTarget();
    const clock = { ms: 0 };
    const relay = build(target, clock);

    await relay.update({ text: 'one' });
    clock.ms = 400;
    await relay.update({ text: 'two' });

    clock.ms = EDIT_INTERVAL_MS;
    await jest.advanceTimersByTimeAsync(EDIT_INTERVAL_MS);

    expect(target.contents('edit')).toEqual(['one', 'two']);
  });

  it('never delays finish, and never sends after it', async () => {
    const target = new RecordingTarget();
    const clock = { ms: 0 };
    const relay = build(target, clock);

    await relay.update({ text: 'one' });
    clock.ms = 100;
    await relay.update({ text: 'held' });
    await relay.finish({ text: 'the answer' });

    expect(target.contents('edit')).toEqual(['one', 'the answer']);

    // A late update after the terminal frame is dropped, and a second finish is
    // a no-op — the last thing passed is the answer, and it stays the answer.
    await relay.update({ text: 'too late' });
    await relay.finish({ text: 'also too late' });
    await jest.advanceTimersByTimeAsync(EDIT_INTERVAL_MS * 2);
    expect(target.contents('edit')).toEqual(['one', 'the answer']);
  });
});

describe('StreamRelay — rollover', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const sentence = 'The quick brown fox jumps over the lazy dog. ';

  it('seals the full message and continues in a new one', async () => {
    const target = new RecordingTarget();
    const clock = { ms: 0 };
    const relay = build(target, clock);

    const long = sentence.repeat(60).trim(); // comfortably past the limit
    expect(long.length).toBeGreaterThan(ROLLOVER_LIMIT);
    await relay.finish({ text: long });

    const [first, ...rest] = target.calls;
    expect(first?.verb).toBe('edit');
    expect(rest.every((c) => c.verb === 'continueWith')).toBe(true);
    for (const call of target.calls) {
      expect(call.message.content.length).toBeLessThanOrEqual(ROLLOVER_LIMIT);
    }
  });

  it('cuts at a sentence, never mid-word', async () => {
    const target = new RecordingTarget();
    const relay = build(target, { ms: 0 });
    await relay.finish({ text: sentence.repeat(60).trim() });
    expect(target.calls[0]?.message.content.endsWith('lazy dog.')).toBe(true);
  });

  it('loses nothing: the messages reassemble the answer', async () => {
    const target = new RecordingTarget();
    const relay = build(target, { ms: 0 });
    const long = sentence.repeat(60).trim();
    await relay.finish({ text: long });

    const strip = (s: string) => s.replace(/\s+/g, '');
    expect(strip(target.contents().join(''))).toBe(strip(long));
  });

  it('edits only the tail once an answer has rolled over', async () => {
    const target = new RecordingTarget();
    const clock = { ms: 0 };
    const relay = build(target, clock);

    const sealed = sentence.repeat(45); // > ROLLOVER_LIMIT
    await relay.update({ text: sealed });
    clock.ms = EDIT_INTERVAL_MS;
    await relay.update({ text: `${sealed}And then a little more.` });
    clock.ms = EDIT_INTERVAL_MS * 2;
    await relay.finish({ text: `${sealed}And then a little more. Done.` });

    // Everything after the first rollover addresses the continued message, and
    // carries only what has not been sealed.
    const last = target.calls[target.calls.length - 1];
    expect(last?.message.content).toContain('And then a little more. Done.');
    expect(last?.message.content.length).toBeLessThan(200);
  });

  it('hangs the card and buttons on the message the answer ends in', async () => {
    const target = new RecordingTarget();
    const relay = build(target, { ms: 0 });
    await relay.finish({
      text: sentence.repeat(60).trim(),
      card: { title: 'A preview', fields: [{ label: 'When', value: 'Today' }] },
      actions: [
        {
          label: 'Confirm',
          style: 'primary',
          action: { kind: 'ai.commit', nonce: 'n1' },
          textFallback: 'Confirm',
        },
      ],
    });

    const last = target.calls[target.calls.length - 1];
    expect(last?.message.embeds).toHaveLength(1);
    expect(last?.message.components).toHaveLength(1);
    // …and nowhere else. Buttons three messages back belong to nothing.
    for (const call of target.calls.slice(0, -1)) {
      expect(call.message.embeds).toEqual([]);
      expect(call.message.components).toEqual([]);
    }
  });

  it('closes and reopens a code fence a rollover landed inside', async () => {
    // The regression: sealed parts were cut with `cutAtBoundary` directly and
    // never saw the fence repair `chunkText` does, so a streamed code block
    // longer than one message rendered as an unterminated fence followed by
    // plain prose.
    const target = new RecordingTarget();
    const relay = build(target, { ms: 0 });
    const code = `${'const answer = 42;\n'.repeat(160)}`;
    await relay.finish({ text: `Here you go:\n\n\`\`\`ts\n${code}\`\`\`\n` });

    expect(target.calls.length).toBeGreaterThan(1);
    for (const call of target.calls) {
      const fences = call.message.content.split('```').length - 1;
      expect(fences % 2).toBe(0);
      expect(call.message.content.length).toBeLessThanOrEqual(2000);
    }
  });

  it('remembers the fence across frames, not just within one', async () => {
    // Each frame renders only the TAIL, so whether the SEALED text ended inside
    // a fence is state that has to survive between frames. Without it the
    // second frame starts over believing it is outside a fence and drops the
    // opening line of a block it is still inside.
    const target = new RecordingTarget();
    const clock = { ms: 0 };
    const relay = build(target, clock);

    const opening = `Here:\n\n\`\`\`ts\n${'const x = 1;\n'.repeat(160)}`;
    await relay.update({ text: opening });
    clock.ms = EDIT_INTERVAL_MS;
    await relay.finish({ text: `${opening}const y = 2;\n\`\`\`\n` });

    const last = target.calls[target.calls.length - 1];
    // The tail is still inside the block, so it opens with a fence of its own.
    expect(last?.message.content.startsWith('```')).toBe(true);
    for (const call of target.calls) {
      expect((call.message.content.split('```').length - 1) % 2).toBe(0);
    }
  });

  it('leaves fence-free text exactly as it was', async () => {
    const target = new RecordingTarget();
    const relay = build(target, { ms: 0 });
    await relay.finish({ text: sentence.repeat(60).trim() });
    for (const call of target.calls) {
      expect(call.message.content).not.toContain('```');
    }
  });

  it('sends the reply follow-ups after the answer, and only on finish', async () => {
    const target = new RecordingTarget();
    const relay = build(target, { ms: 0 });
    await relay.finish({
      text: 'Here you go:',
      followUps: [{ text: '…and more:' }],
    });
    expect(target.calls.map((c) => c.verb)).toEqual(['edit', 'send']);
    expect(target.contents('send')).toEqual(['…and more:']);
  });
});

describe('StreamRelay — modals', () => {
  it('stays silent when the caller will open the modal instead', async () => {
    const target = new RecordingTarget();
    const relay = new StreamRelay({
      target,
      caps: capabilitiesFor(true),
      store: new MemoryPendingActionStore(),
      modalId: 'the-action-id',
    });
    await relay.finish({
      text: 'How much?',
      form: {
        title: 'Log progress',
        fields: [{ key: 'n', label: 'How much', kind: 'number' }],
      },
    });
    expect(target.calls).toEqual([]);
  });

  it('folds the ask into words when it cannot open one', async () => {
    const target = new RecordingTarget();
    const relay = new StreamRelay({
      target,
      caps: capabilitiesFor(true),
      store: new MemoryPendingActionStore(),
    });
    await relay.finish({
      text: 'How much?',
      form: {
        title: 'Log progress',
        fields: [{ key: 'n', label: 'How much', kind: 'number' }],
      },
    });
    // Not just the prose: the form's own ask survives, in bot-core's wording,
    // because a question with nothing to type into is not an answer.
    expect(target.contents('edit')[0]).toContain('How much?');
    expect(target.contents('edit')[0]).toContain(
      'Log progress — tell me: How much',
    );
  });

  it('carries the caller note through to the folded message', async () => {
    const target = new RecordingTarget();
    const relay = new StreamRelay({
      target,
      caps: capabilitiesFor(true),
      store: new MemoryPendingActionStore(),
      formNote: 'Or pass amount: on the command.',
    });
    await relay.finish({
      text: 'How much?',
      form: {
        title: 'Log progress',
        fields: [{ key: 'n', label: 'How much', kind: 'number' }],
      },
    });
    expect(target.contents('edit')[0]).toContain(
      'Or pass amount: on the command.',
    );
  });
});
