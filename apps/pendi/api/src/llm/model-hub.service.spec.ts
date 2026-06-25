import { ModelHubService } from './model-hub.service';
import type { ConfigService } from '@nestjs/config';
import type { LlmHubRepository } from '@pendi/data';
import type { AnthropicProvider } from './anthropic.provider';
import type { SarvamProvider } from './sarvam.provider';
import type { LlmRequest, LlmResponse } from './llm-provider';

// No DB-backed overrides in these tests — routing falls to the env defaults.
const fakeHub = {
  getRoutes: async () => null,
  setStatus: async () => {},
  record: async () => {},
} as unknown as LlmHubRepository;

function cfg(env: Record<string, string>): ConfigService {
  return { get: (k: string) => env[k] } as unknown as ConfigService;
}

function fakeProvider(id: string, configured: boolean) {
  const calls: LlmRequest[] = [];
  return {
    id,
    isConfigured: () => configured,
    complete: async (req: LlmRequest): Promise<LlmResponse> => {
      calls.push(req);
      return { text: '{}', json: {}, provider: id, model: req.model };
    },
    calls,
  };
}

function build(
  env: Record<string, string>,
  sarvamOn: boolean,
  anthropicOn: boolean,
) {
  const sarvam = fakeProvider('sarvam', sarvamOn);
  const anthropic = fakeProvider('anthropic', anthropicOn);
  const hub = new ModelHubService(
    cfg(env),
    anthropic as unknown as AnthropicProvider,
    sarvam as unknown as SarvamProvider,
    fakeHub,
  );
  return { hub, sarvam, anthropic };
}

const REQ = { maxTokens: 10, messages: [] };

describe('ModelHubService', () => {
  it('routes the classification step to Sarvam by default', async () => {
    const { hub, sarvam, anthropic } = build({}, true, true);
    expect(hub.isAvailable('amenity-enrich')).toBe(true);
    const res = await hub.complete('amenity-enrich', REQ);
    expect(sarvam.calls).toHaveLength(1);
    expect(anthropic.calls).toHaveLength(0);
    expect(sarvam.calls[0].model).toBe('sarvam-30b');
    expect(res?.provider).toBe('sarvam');
  });

  it('falls back to Anthropic when Sarvam is unconfigured', async () => {
    const { hub, sarvam, anthropic } = build({}, false, true);
    const res = await hub.complete('game-classify', REQ);
    expect(sarvam.calls).toHaveLength(0);
    expect(anthropic.calls).toHaveLength(1);
    expect(anthropic.calls[0].model).toBe('claude-haiku-4-5');
    expect(res?.provider).toBe('anthropic');
  });

  it('is unavailable and returns null when no provider is configured', async () => {
    const { hub } = build({}, false, false);
    expect(hub.isAvailable('amenity-enrich')).toBe(false);
    expect(await hub.complete('amenity-enrich', REQ)).toBeNull();
  });

  it('honors PENDI_CLASSIFY_PROVIDER=anthropic over the Sarvam default', async () => {
    const { hub, sarvam, anthropic } = build(
      { PENDI_CLASSIFY_PROVIDER: 'anthropic' },
      true,
      true,
    );
    await hub.complete('amenity-enrich', REQ);
    expect(anthropic.calls).toHaveLength(1);
    expect(sarvam.calls).toHaveLength(0);
  });

  it('honors a per-feature override and custom models', async () => {
    const { hub, sarvam, anthropic } = build(
      {
        PENDI_LLM_AMENITY_ENRICH_PROVIDER: 'anthropic',
        PENDI_SARVAM_MODEL: 'sarvam-30b',
        PENDI_SUGGEST_MODEL: 'claude-opus-4-8',
      },
      true,
      true,
    );
    await hub.complete('amenity-enrich', REQ); // overridden → anthropic
    await hub.complete('game-classify', REQ); // group default → sarvam
    expect(anthropic.calls[0].model).toBe('claude-opus-4-8');
    expect(sarvam.calls[0].model).toBe('sarvam-30b');
  });

  // Chat is exposed via route() (it runs its own Anthropic loop), not complete().
  it('routes chat to Anthropic only, even when Sarvam is the group default', async () => {
    const { hub } = build({ PENDI_CLASSIFY_PROVIDER: 'sarvam' }, true, true);
    expect(await hub.route('chat')).toEqual({
      provider: 'anthropic',
      model: 'claude-opus-4-8',
    });
    expect(hub.isAvailable('chat')).toBe(true);
  });

  it('chat is unavailable without Anthropic, even if Sarvam is configured', async () => {
    const { hub } = build({}, true, false);
    expect(hub.isAvailable('chat')).toBe(false);
    expect(await hub.route('chat')).toBeNull();
  });

  it('honors PENDI_CHAT_MODEL for the chat route', async () => {
    const { hub } = build(
      { PENDI_CHAT_MODEL: 'claude-sonnet-4-6' },
      false,
      true,
    );
    expect(await hub.route('chat')).toEqual({
      provider: 'anthropic',
      model: 'claude-sonnet-4-6',
    });
  });

  it('publishes per-feature eligible providers (chat is Anthropic-only)', async () => {
    let published: { featureProviders?: Record<string, string[]> } = {};
    const capturingHub = {
      getRoutes: async () => null,
      setStatus: async (s: { featureProviders?: Record<string, string[]> }) => {
        published = s;
      },
      record: async () => {},
    } as unknown as LlmHubRepository;
    const hub = new ModelHubService(
      cfg({}),
      fakeProvider('anthropic', true) as unknown as AnthropicProvider,
      fakeProvider('sarvam', true) as unknown as SarvamProvider,
      capturingHub,
    );
    await hub.onApplicationBootstrap();
    expect(published.featureProviders?.chat).toEqual(['anthropic']);
    expect(published.featureProviders?.['amenity-enrich']).toEqual(
      expect.arrayContaining(['anthropic', 'sarvam']),
    );
  });

  it('records externally-run model usage (chat) into metrics', () => {
    const records: Record<string, unknown>[] = [];
    const capturingHub = {
      getRoutes: async () => null,
      setStatus: async () => {},
      record: async (m: Record<string, unknown>) => {
        records.push(m);
      },
    } as unknown as LlmHubRepository;
    const hub = new ModelHubService(
      cfg({}),
      fakeProvider('anthropic', true) as unknown as AnthropicProvider,
      fakeProvider('sarvam', false) as unknown as SarvamProvider,
      capturingHub,
    );
    hub.recordUsage('chat', {
      provider: 'anthropic',
      model: 'claude-opus-4-8',
      ok: true,
      latencyMs: 123,
      usage: { inputTokens: 10, outputTokens: 5 },
    });
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      feature: 'chat',
      provider: 'anthropic',
      model: 'claude-opus-4-8',
      ok: true,
      inTokens: 10,
      outTokens: 5,
    });
  });
});
