import { ModelHubService } from './model-hub.service';
import type { ConfigService } from '@nestjs/config';
import type { LlmHubRepository, LlmRoutesConfig } from '@pendi/data';
import type { AnthropicProvider } from './anthropic.provider';
import type { SarvamProvider } from './sarvam.provider';
import type { OpenRouterProvider } from './openrouter.provider';
import type { LlmRequest, LlmResponse } from './llm-provider';

// No DB-backed overrides here, so routing falls to the env defaults.
const fakeHub = {
  getRoutes: async () => null,
  setStatus: async () => {},
  record: async () => {},
} as unknown as LlmHubRepository;

function cfg(env: Record<string, string>): ConfigService {
  return { get: (k: string) => env[k] } as unknown as ConfigService;
}

function fakeProvider(id: string, configured: boolean, agentCapable = false) {
  const calls: LlmRequest[] = [];
  return {
    id,
    isConfigured: () => configured,
    complete: async (req: LlmRequest): Promise<LlmResponse> => {
      calls.push(req);
      return { text: '{}', json: {}, provider: id, model: req.model };
    },
    // The client itself is irrelevant to routing; the PRESENCE of the method is
    // what marks a provider able to drive the chat agent loop.
    ...(agentCapable
      ? { agentClient: () => (configured ? ({} as unknown) : null) }
      : {}),
    calls,
  };
}

function build(
  env: Record<string, string>,
  on: { sarvam?: boolean; anthropic?: boolean; openrouter?: boolean },
  hub: LlmHubRepository = fakeHub,
) {
  const sarvam = fakeProvider('sarvam', on.sarvam ?? false);
  const anthropic = fakeProvider('anthropic', on.anthropic ?? false, true);
  const openrouter = fakeProvider('openrouter', on.openrouter ?? false, true);
  const svc = new ModelHubService(
    cfg(env),
    anthropic as unknown as AnthropicProvider,
    sarvam as unknown as SarvamProvider,
    openrouter as unknown as OpenRouterProvider,
    hub,
  );
  return { svc, sarvam, anthropic, openrouter };
}

const REQ = { maxTokens: 10, messages: [] };

describe('ModelHubService', () => {
  it('routes the classification step to OpenRouter by default', async () => {
    const { svc, sarvam, anthropic, openrouter } = build(
      {},
      { sarvam: true, anthropic: true, openrouter: true },
    );
    expect(svc.isAvailable('amenity-enrich')).toBe(true);
    const res = await svc.complete('amenity-enrich', REQ);
    expect(openrouter.calls).toHaveLength(1);
    expect(sarvam.calls).toHaveLength(0);
    expect(anthropic.calls).toHaveLength(0);
    expect(openrouter.calls[0].model).toBe('openai/gpt-oss-120b');
    expect(res?.provider).toBe('openrouter');
  });

  it('falls back to the next keyed provider when OpenRouter is unconfigured', async () => {
    const { svc, anthropic, openrouter } = build(
      {},
      { anthropic: true, openrouter: false },
    );
    const res = await svc.complete('game-classify', REQ);
    expect(openrouter.calls).toHaveLength(0);
    expect(anthropic.calls).toHaveLength(1);
    expect(anthropic.calls[0].model).toBe('claude-haiku-4-5');
    expect(res?.provider).toBe('anthropic');
  });

  it('is unavailable and returns null when no provider is configured', async () => {
    const { svc } = build({}, {});
    expect(svc.isAvailable('amenity-enrich')).toBe(false);
    expect(await svc.complete('amenity-enrich', REQ)).toBeNull();
  });

  it('honors PENDI_CLASSIFY_PROVIDER=sarvam over the OpenRouter default', async () => {
    const { svc, sarvam, openrouter } = build(
      { PENDI_CLASSIFY_PROVIDER: 'sarvam' },
      { sarvam: true, anthropic: true, openrouter: true },
    );
    await svc.complete('amenity-enrich', REQ);
    expect(sarvam.calls).toHaveLength(1);
    expect(openrouter.calls).toHaveLength(0);
    expect(sarvam.calls[0].model).toBe('sarvam-30b');
  });

  it('honors a per-feature override and custom models', async () => {
    const { svc, anthropic, openrouter } = build(
      {
        PENDI_LLM_AMENITY_ENRICH_PROVIDER: 'anthropic',
        PENDI_SUGGEST_MODEL: 'claude-opus-4-8',
        PENDI_OPENROUTER_MODEL: 'google/gemini-2.5-flash-lite',
      },
      { sarvam: true, anthropic: true, openrouter: true },
    );
    await svc.complete('amenity-enrich', REQ); // overridden → anthropic
    await svc.complete('game-classify', REQ); // group default → openrouter
    expect(anthropic.calls[0].model).toBe('claude-opus-4-8');
    expect(openrouter.calls[0].model).toBe('google/gemini-2.5-flash-lite');
  });

  // Chat runs the agent loop, so it is exposed via route()/agentClient() rather
  // than complete().
  it('routes chat to OpenRouter (gpt-oss) by default', async () => {
    const { svc } = build(
      {},
      { sarvam: true, anthropic: true, openrouter: true },
    );
    expect(await svc.route('chat')).toEqual({
      provider: 'openrouter',
      model: 'openai/gpt-oss-120b',
    });
    expect(svc.isAvailable('chat')).toBe(true);
  });

  it('falls chat back to Anthropic when OpenRouter is unconfigured', async () => {
    const { svc } = build({}, { anthropic: true, openrouter: false });
    expect(await svc.route('chat')).toEqual({
      provider: 'anthropic',
      model: 'claude-opus-4-8',
    });
  });

  it('chat is unavailable when only Sarvam is configured (no agent client)', async () => {
    const { svc } = build({}, { sarvam: true });
    expect(svc.isAvailable('chat')).toBe(false);
    expect(await svc.route('chat')).toBeNull();
  });

  it('honors PENDI_LLM_CHAT_PROVIDER=anthropic and PENDI_CHAT_MODEL', async () => {
    const { svc } = build(
      {
        PENDI_LLM_CHAT_PROVIDER: 'anthropic',
        PENDI_CHAT_MODEL: 'claude-sonnet-4-6',
      },
      { anthropic: true, openrouter: true },
    );
    expect(await svc.route('chat')).toEqual({
      provider: 'anthropic',
      model: 'claude-sonnet-4-6',
    });
  });

  it('exposes agent clients only for keyed agent-capable providers', () => {
    const { svc } = build(
      {},
      { sarvam: true, anthropic: true, openrouter: false },
    );
    expect(svc.agentClient('anthropic')).not.toBeNull();
    expect(svc.agentClient('openrouter')).toBeNull(); // no key
    expect(svc.agentClient('sarvam')).toBeNull(); // can't drive the loop
  });

  it('applies the admin global default route to eligible features only', async () => {
    const routesHub = {
      getRoutes: async (): Promise<LlmRoutesConfig> => ({
        features: {},
        defaultRoute: { provider: 'sarvam', model: 'sarvam-30b' },
        updatedAt: new Date().toISOString(),
      }),
      setStatus: async () => {},
      record: async () => {},
    } as unknown as LlmHubRepository;
    const { svc, sarvam } = build(
      {},
      { sarvam: true, anthropic: true, openrouter: true },
      routesHub,
    );
    // Classification: sarvam is eligible → the default switch wins.
    await svc.complete('game-classify', REQ);
    expect(sarvam.calls).toHaveLength(1);
    // Chat: sarvam can't drive the agent loop → env default (openrouter) holds.
    expect(await svc.route('chat')).toEqual({
      provider: 'openrouter',
      model: 'openai/gpt-oss-120b',
    });
  });

  it('a per-feature override beats the global default route', async () => {
    const routesHub = {
      getRoutes: async (): Promise<LlmRoutesConfig> => ({
        features: {
          'game-classify': { provider: 'anthropic', model: 'claude-haiku-4-5' },
        },
        defaultRoute: { provider: 'openrouter', model: 'openai/gpt-oss-120b' },
        updatedAt: new Date().toISOString(),
      }),
      setStatus: async () => {},
      record: async () => {},
    } as unknown as LlmHubRepository;
    const { svc, anthropic, openrouter } = build(
      {},
      { sarvam: true, anthropic: true, openrouter: true },
      routesHub,
    );
    await svc.complete('game-classify', REQ);
    expect(anthropic.calls).toHaveLength(1);
    expect(openrouter.calls).toHaveLength(0);
  });

  it('publishes per-feature eligible providers and model catalogs', async () => {
    let published: {
      featureProviders?: Record<string, string[]>;
      providers?: Record<string, { models?: string[] }>;
    } = {};
    const capturingHub = {
      getRoutes: async () => null,
      setStatus: async (s: typeof published) => {
        published = s;
      },
      record: async () => {},
    } as unknown as LlmHubRepository;
    const { svc } = build(
      {},
      { sarvam: true, anthropic: true, openrouter: true },
      capturingHub,
    );
    await svc.onApplicationBootstrap();
    expect(published.featureProviders?.chat).toEqual([
      'openrouter',
      'anthropic',
    ]);
    expect(published.featureProviders?.['amenity-enrich']).toEqual(
      expect.arrayContaining(['anthropic', 'sarvam', 'openrouter']),
    );
    expect(published.providers?.openrouter?.models).toEqual(
      expect.arrayContaining([
        'openai/gpt-oss-120b',
        'google/gemini-2.5-flash-lite',
        // The `~` is part of the id — an alias following the newest V4 Flash.
        // Pinned so a future reader cannot "fix" it as a typo.
        '~deepseek/deepseek-v4-flash-latest',
        'deepseek/deepseek-v4.1-flash',
        'deepseek/deepseek-v4-pro',
      ]),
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
    const { svc } = build({}, { openrouter: true }, capturingHub);
    svc.recordUsage('chat', {
      provider: 'openrouter',
      model: 'openai/gpt-oss-120b',
      ok: true,
      latencyMs: 123,
      usage: { inputTokens: 10, outputTokens: 5 },
    });
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      feature: 'chat',
      provider: 'openrouter',
      model: 'openai/gpt-oss-120b',
      ok: true,
      inTokens: 10,
      outTokens: 5,
    });
  });
});
