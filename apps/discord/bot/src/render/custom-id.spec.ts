import {
  decodeAction,
  MemoryPendingActionStore,
  type BotAction,
} from '@pendi/bot-core';
import { customIdFor, DISCORD_CUSTOM_ID_LIMIT } from './custom-id';

describe('customIdFor', () => {
  it('encodes a small action inline, and it round-trips', async () => {
    const store = new MemoryPendingActionStore();
    const action: BotAction = {
      kind: 'tracker.log',
      trackerId: 'tracker:water',
      delta: 1,
    };
    const id = await customIdFor(action, store);
    expect(id.length).toBeLessThanOrEqual(DISCORD_CUSTOM_ID_LIMIT);
    expect(decodeAction(id)).toEqual(action);
  });

  it('spills an oversized action to the store and draws a ref', async () => {
    const store = new MemoryPendingActionStore();
    const action: BotAction = {
      kind: 'todo.done',
      todoId: `todo:${'x'.repeat(200)}`,
    };
    const id = await customIdFor(action, store);

    expect(id.length).toBeLessThanOrEqual(DISCORD_CUSTOM_ID_LIMIT);
    const decoded = decodeAction(id);
    expect(decoded).toEqual({
      kind: 'ref',
      of: 'todo.done',
      nonce: expect.any(String),
    });

    // The envelope resolves back to the action the renderer was given, which is
    // what makes a spilled button behave exactly like an inline one.
    const nonce = (decoded as { nonce: string }).nonce;
    expect(await store.peek(nonce)).toEqual(action);
  });

  it('keeps every id inside the Discord limit, whatever the payload', async () => {
    const store = new MemoryPendingActionStore();
    for (const size of [1, 40, 90, 96, 200, 4000]) {
      const id = await customIdFor(
        { kind: 'playlist.ep', mediaId: 'm'.repeat(size) },
        store,
      );
      expect(id.length).toBeLessThanOrEqual(DISCORD_CUSTOM_ID_LIMIT);
    }
  });
});
