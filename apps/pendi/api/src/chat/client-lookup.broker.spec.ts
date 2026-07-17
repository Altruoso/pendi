import type { ChatSink } from '@pendi/agent';
import type { MediaSearchResponse } from '@pendi/types';
import { ClientLookupBroker } from './client-lookup.broker';

/** Captures the lookup event the broker emits down the chat stream. */
function captureSink() {
  const events: { type: string; id?: string; query?: string; kind?: string }[] =
    [];
  const sink: ChatSink = {
    emit: (ev) => events.push(ev as (typeof events)[number]),
  };
  return { sink, events };
}

const ANSWER: MediaSearchResponse = {
  results: [
    {
      provider: 'tvmaze',
      externalId: '1',
      kind: 'tv',
      title: 'Bridgerton',
    },
  ],
  providers: ['tvmaze', 'anilist'],
};

describe('ClientLookupBroker', () => {
  it('emits a lookup event and resolves with the delivered answer', async () => {
    const broker = new ClientLookupBroker();
    const { sink, events } = captureSink();

    const pending = broker.request('u1', sink, 'bridgerton', 'tv');
    expect(events).toHaveLength(1);
    expect(events[0].type).toBe('lookup');
    expect(events[0].query).toBe('bridgerton');
    expect(events[0].kind).toBe('tv');
    const id = events[0].id!;

    expect(broker.deliver('u1', id, ANSWER)).toBe(true);
    await expect(pending).resolves.toEqual(ANSWER);
    // A second delivery for the same id has no waiter left.
    expect(broker.deliver('u1', id, ANSWER)).toBe(false);
  });

  it("refuses another user's delivery and ignores unknown ids", async () => {
    const broker = new ClientLookupBroker();
    const { sink, events } = captureSink();

    const pending = broker.request('u1', sink, 'berserk');
    const id = events[0].id!;
    expect(broker.deliver('intruder', id, ANSWER)).toBe(false);
    expect(broker.deliver('u1', 'not-a-real-id', ANSWER)).toBe(false);

    // The rightful owner still gets the answer afterward.
    expect(broker.deliver('u1', id, ANSWER)).toBe(true);
    await expect(pending).resolves.toEqual(ANSWER);
  });

  it('resolves null on timeout so the caller can fall back server-side', async () => {
    jest.useFakeTimers();
    try {
      const broker = new ClientLookupBroker();
      const { sink, events } = captureSink();
      const pending = broker.request('u1', sink, 'orphaned');
      jest.advanceTimersByTime(9_000);
      await expect(pending).resolves.toBeNull();
      // A too-late delivery is rejected — the waiter is gone.
      expect(broker.deliver('u1', events[0].id!, ANSWER)).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });
});
