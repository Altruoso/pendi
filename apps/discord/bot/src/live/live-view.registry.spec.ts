import { MemoryPendingActionStore, type TokenBroker } from '@pendi/bot-core';
import type { DiscordBotConfig } from '../config/discord-bot.config';
import type { TokenBrokerService } from '../link/token-broker.service';
import type { DiscordMessage } from '../render/renderer';
import type { BotRuntimeService } from '../runtime/bot-runtime.service';
import {
  IDLE_TTL_MS,
  LiveViewRegistry,
  type LiveCardEditor,
  type LiveCardHandle,
} from './live-view.registry';

const PENDI_USER = 'user:sam';
const DISCORD_USER = '1234567890';

/** A broker that answers for one identity and refuses every other. */
function brokerFor(pendiUserId = PENDI_USER): TokenBroker {
  return {
    async resolve(_platform, platformUserId) {
      if (platformUserId !== DISCORD_USER) {
        return { linked: false, linkUrl: 'https://pendi.io/link/abc' };
      }
      return {
        linked: true,
        pendiUserId,
        token: 'a-token',
        expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
      };
    },
    async unlink() {},
  };
}

class FakeEditor implements LiveCardEditor {
  readonly edits: { handle: LiveCardHandle; message: DiscordMessage }[] = [];
  shouldThrow = false;

  async edit(handle: LiveCardHandle, message: DiscordMessage): Promise<void> {
    if (this.shouldThrow) throw new Error('message gone');
    this.edits.push({ handle, message });
  }
}

function session(over: Record<string, unknown> = {}) {
  const now = Date.now();
  return {
    startedAt: new Date(now - 5 * 60_000).toISOString(),
    workMin: 25,
    breakMin: 5,
    phase: 'work',
    phaseStartedAt: new Date(now - 5 * 60_000).toISOString(),
    phaseEndsAt: new Date(now + 20 * 60_000).toISOString(),
    completedIntervals: 1,
    version: 3,
    updatedAt: new Date(now).toISOString(),
    ...over,
  };
}

function build(
  editor: LiveCardEditor,
  broker: TokenBroker | null = brokerFor(),
) {
  const config = {
    apiBaseUrl: () => 'http://api.internal/api',
  } as unknown as DiscordBotConfig;
  const brokers = { broker } as unknown as TokenBrokerService;
  const runtimes = {
    store: new MemoryPendingActionStore(),
  } as unknown as BotRuntimeService;
  return new LiveViewRegistry(config, brokers, runtimes, editor);
}

const restHandle: LiveCardHandle = {
  kind: 'rest',
  channelId: 'chan-1',
  messageId: 'msg-1',
};

describe('LiveViewRegistry — who is watched', () => {
  it('drops a cue for somebody with no card on screen, before any work', async () => {
    const editor = new FakeEditor();
    const registry = build(editor);
    const fetchSpy = jest.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    await registry.onFocusChanged('user:someone-else');

    expect(editor.edits).toEqual([]);
    // The filter is the point: no session minted, no request made.
    expect(fetchSpy).not.toHaveBeenCalled();
    registry.onModuleDestroy();
  });

  it('keeps one card per person — a new run replaces the handle', async () => {
    const registry = build(new FakeEditor());
    await registry.register(DISCORD_USER, false, restHandle);
    await registry.register(DISCORD_USER, false, {
      kind: 'rest',
      channelId: 'chan-1',
      messageId: 'msg-2',
    });
    expect(registry.size).toBe(1);
    registry.onModuleDestroy();
  });

  it('does not register somebody who is not linked', async () => {
    const registry = build(new FakeEditor());
    await registry.register('some-other-snowflake', false, restHandle);
    expect(registry.size).toBe(0);
    registry.onModuleDestroy();
  });

  it('forgets a card when asked', async () => {
    const registry = build(new FakeEditor());
    await registry.register(DISCORD_USER, false, restHandle);
    await registry.forget(DISCORD_USER);
    expect(registry.size).toBe(0);
    registry.onModuleDestroy();
  });

  it('is inert with no broker — an unconfigured bot watches nothing', async () => {
    const editor = new FakeEditor();
    const registry = build(editor, null);
    await registry.register(DISCORD_USER, false, restHandle);
    await registry.onFocusChanged(PENDI_USER);
    expect(registry.size).toBe(0);
    expect(editor.edits).toEqual([]);
    registry.onModuleDestroy();
  });
});

describe('LiveViewRegistry — redrawing', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  function answerWith(body: unknown) {
    const impl = jest.fn(async () =>
      body === null
        ? new Response('', { status: 200 })
        : new Response(JSON.stringify(body), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
    );
    globalThis.fetch = impl as unknown as typeof fetch;
    return impl;
  }

  it('re-reads the session and edits the card', async () => {
    const editor = new FakeEditor();
    const registry = build(editor);
    await registry.register(DISCORD_USER, false, restHandle);

    answerWith(session());
    await registry.onFocusChanged(PENDI_USER);

    expect(editor.edits).toHaveLength(1);
    expect(editor.edits[0]?.handle).toEqual(restHandle);
    expect(editor.edits[0]?.message.embeds[0]?.title).toBe('Focusing');
    registry.onModuleDestroy();
  });

  it('says the timer stopped when the server answers with nothing', async () => {
    const editor = new FakeEditor();
    const registry = build(editor);
    await registry.register(DISCORD_USER, false, restHandle);

    // An empty 200 is "no timer", never a 404 — see docs/BOT.md.
    answerWith(null);
    await registry.onFocusChanged(PENDI_USER);

    expect(editor.edits[0]?.message.content).toContain('No timer running');
    expect(editor.edits[0]?.message.embeds).toEqual([]);
    registry.onModuleDestroy();
  });

  it('does not edit twice for two cues that draw the same card', async () => {
    const editor = new FakeEditor();
    const registry = build(editor);
    await registry.register(DISCORD_USER, false, restHandle);

    const frozen = session();
    answerWith(frozen);
    await registry.onFocusChanged(PENDI_USER);
    await registry.onFocusChanged(PENDI_USER);

    expect(editor.edits).toHaveLength(1);
    registry.onModuleDestroy();
  });

  it('edits again when the card actually changed', async () => {
    const editor = new FakeEditor();
    const registry = build(editor);
    await registry.register(DISCORD_USER, false, restHandle);

    answerWith(session());
    await registry.onFocusChanged(PENDI_USER);
    answerWith(
      session({
        phase: 'paused',
        phaseEndsAt: undefined,
        pausedFrom: 'work',
        pausedRemainingSec: 600,
      }),
    );
    await registry.onFocusChanged(PENDI_USER);

    expect(editor.edits).toHaveLength(2);
    expect(editor.edits[1]?.message.embeds[0]?.title).toBe('Paused');
    registry.onModuleDestroy();
  });

  it('stops reading somebody the moment they disconnect', async () => {
    // The defect this guards: a `SessionCache` here had no unlink hook —
    // `ctx.unlink()` is bound to the RUNTIME's cache — so after somebody
    // disconnected, this one went on holding a valid token and went on reading
    // their live session, and editing their card, for up to fourteen minutes.
    // Asking the broker every time is what makes the next cue the last one.
    const editor = new FakeEditor();
    let linked = true;
    const broker: TokenBroker = {
      async resolve(_platform, platformUserId) {
        if (!linked || platformUserId !== DISCORD_USER) {
          return { linked: false, linkUrl: 'https://pendi.io/link/abc' };
        }
        return {
          linked: true,
          pendiUserId: PENDI_USER,
          token: 'a-token',
          expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
        };
      },
      async unlink() {},
    };
    const registry = build(editor, broker);
    await registry.register(DISCORD_USER, false, restHandle);

    answerWith(session());
    await registry.onFocusChanged(PENDI_USER);
    expect(editor.edits).toHaveLength(1);

    // They disconnect in Settings. No TTL to wait out.
    linked = false;
    await registry.onFocusChanged(PENDI_USER);
    expect(editor.edits).toHaveLength(1);
    registry.onModuleDestroy();
  });

  it('tells the broker when the token it read with was rejected', async () => {
    // A 401 means the session is dead — revoked, or the secret rotated. A
    // device-auth broker holds its grant until something evicts it, so without
    // this the next resolve hands back the same dead session forever. Dropping
    // the view is not enough: the view is not what went stale.
    const editor = new FakeEditor();
    const invalidated: string[] = [];
    const broker: TokenBroker = {
      ...brokerFor(),
      async invalidate(_platform, platformUserId) {
        invalidated.push(platformUserId);
      },
    };
    const registry = build(editor, broker);
    await registry.register(DISCORD_USER, false, restHandle);

    // The API rejects the read.
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ message: 'nope' }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch;
    await registry.onFocusChanged(PENDI_USER);

    expect(invalidated).toEqual([DISCORD_USER]);
    expect(registry.size).toBe(0);
    registry.onModuleDestroy();
  });

  it('survives a broker with no invalidate to call', async () => {
    // It is optional on the port, so the adapter must not assume it.
    const editor = new FakeEditor();
    const registry = build(editor, brokerFor());
    await registry.register(DISCORD_USER, false, restHandle);
    globalThis.fetch = (async () =>
      new Response('', { status: 401 })) as unknown as typeof fetch;
    await expect(registry.onFocusChanged(PENDI_USER)).resolves.toBeUndefined();
    registry.onModuleDestroy();
  });

  it('stops watching a card it can no longer edit', async () => {
    const editor = new FakeEditor();
    editor.shouldThrow = true;
    const registry = build(editor);
    await registry.register(DISCORD_USER, false, restHandle);

    answerWith(session());
    await registry.onFocusChanged(PENDI_USER);

    expect(registry.size).toBe(0);
    registry.onModuleDestroy();
  });
});

describe('LiveViewRegistry — expiry', () => {
  it('drops an ephemeral card once its interaction webhook has closed', async () => {
    const editor = new FakeEditor();
    const registry = build(editor);
    await registry.register(DISCORD_USER, true, {
      kind: 'webhook',
      token: 'tok',
      messageId: 'msg-1',
      expiresAtMs: Date.now() - 1,
    });

    const fetchSpy = jest.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    await registry.onFocusChanged(PENDI_USER);

    // Unreachable forever — it heals on the next press, which is a fresh
    // interaction with a fresh token.
    expect(editor.edits).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(registry.size).toBe(0);
    registry.onModuleDestroy();
  });

  it('sweeps a card nobody has touched in hours', async () => {
    const registry = build(new FakeEditor());
    await registry.register(DISCORD_USER, false, restHandle);
    expect(registry.size).toBe(1);

    registry.sweep(Date.now() + IDLE_TTL_MS - 1_000);
    expect(registry.size).toBe(1);

    registry.sweep(Date.now() + IDLE_TTL_MS + 1_000);
    expect(registry.size).toBe(0);
    registry.onModuleDestroy();
  });
});
