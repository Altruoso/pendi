import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type Anthropic from '@anthropic-ai/sdk';
import type { Response } from 'express';
import type { ChatCard, HealthSnapshot, OnboardingProfile } from '@pendi/types';
import { dedupeSearchResults } from '@pendi/media-providers';
import {
  buildContextBlock,
  commitInputFor,
  COMMITTABLE_TOOLS,
  runChatTurn,
  runLlmTool,
  HISTORY_LIMIT,
  type ChatSink,
  type ClientClock,
  type MediaSearchPort,
  type ToolCtx,
} from '@pendi/agent';
import { ProfileRepository } from '../profile/profile.repository';
import { HealthSnapshotRepository, RhythmRepository } from '@pendi/data';
import { ChatMessageRepository } from './chat.repository';
import { ClientLookupBroker } from './client-lookup.broker';
import { MediaReleaseRepository } from '../media/media.repository';
import { OverrideRepository } from '../plans/plans.repository';
import { ReminderRepository, TodoRepository } from '../todos/todos.repository';
import { PlansService } from '../plans/plans.service';
import { WeatherService } from '../weather/weather.service';
import { MediaService } from '../media/media.service';
import { TrackedMediaService } from '../media/tracked-media.service';
import { ReleaseSyncService } from '../media/release-sync.service';
import { PursuitsService } from '../pursuits/pursuits.service';
import { GameClassifierService } from '../pursuits/game-classifier.service';
import { ExamsService } from '../todos/exams.service';
import { FocusService } from '../todos/focus.service';
import { ProjectsService } from '../projects/projects.service';
import { TrackerService } from '../tracker/tracker.service';
import { SocialService } from '../social/social.service';
import { EntitlementService } from '@pendi/billing';
import { ModelHubService } from '../llm/model-hub.service';

export type { ClientClock } from '@pendi/agent';

/** `client` is any Anthropic-COMPATIBLE client, not necessarily Anthropic's. */
interface ChatRoute {
  provider: string;
  model: string;
  client: Anthropic;
}

/**
 * The hosted chat endpoint — a thin NestJS wrapper around @pendi/agent, which
 * owns the persona, the tools and the agentic loop and is shared VERBATIM with
 * the on-device path, so hosted behaviour cannot drift from it.
 */
@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);
  private readonly busy = new Set<string>();
  /** One commit at a time per user: every tool does freshProfile → save, so
   *  parallel confirms silently drop a write. */
  private readonly commitLocks = new Map<string, Promise<unknown>>();
  /** A turn persists its message and preview cards only at stream END, so a
   *  commit/dismiss arriving mid-stream must wait — settling earlier finds no
   *  stored card, no-ops, and a reload re-offers the actioned preview. */
  private readonly turnDone = new Map<string, Promise<void>>();
  /** Server-side web search, billed per search. `PENDI_CHAT_WEB_SEARCH=off` is
   *  the kill-switch for cost-sensitive deployments. */
  private readonly webSearchEnabled: boolean;

  constructor(
    config: ConfigService,
    private readonly hub: ModelHubService,
    private readonly lookups: ClientLookupBroker,
    private readonly profiles: ProfileRepository,
    private readonly chatMessages: ChatMessageRepository,
    private readonly releases: MediaReleaseRepository,
    private readonly todos: TodoRepository,
    private readonly plans: PlansService,
    private readonly weather: WeatherService,
    private readonly releaseSync: ReleaseSyncService,
    private readonly overrides: OverrideRepository,
    private readonly reminders: ReminderRepository,
    /** The SERVICE and not the repository, exactly as `trackers` below is: a
     *  title marked in chat moves this person's position in every comparison the
     *  row feeds, and only the service issues that cue. */
    private readonly trackedMedia: TrackedMediaService,
    private readonly healthSnapshots: HealthSnapshotRepository,
    private readonly pursuitsSvc: PursuitsService,
    private readonly gameClassifier: GameClassifierService,
    private readonly exams: ExamsService,
    private readonly rhythms: RhythmRepository,
    private readonly projectsSvc: ProjectsService,
    private readonly media: MediaService,
    private readonly trackersSvc: TrackerService,
    private readonly focusSvc: FocusService,
    // Optional so a construction without the billing module still works.
    @Optional() private readonly entitlement?: EntitlementService,
    // Optional because `ToolCtx.social` is the one port allowed to be absent.
    @Optional() private readonly socialSvc?: SocialService,
  ) {
    this.webSearchEnabled =
      (config.get<string>('PENDI_CHAT_WEB_SEARCH') ?? 'on')
        .trim()
        .toLowerCase() !== 'off';
  }

  get available(): boolean {
    return this.hub.isAvailable('chat');
  }

  /** Undefined when no chat-capable provider is keyed. */
  async resolveModel(): Promise<string | undefined> {
    return (await this.resolveRoute())?.model;
  }

  private async resolveRoute(): Promise<ChatRoute | null> {
    const route = await this.hub.route('chat');
    if (!route) return null;
    const client = this.hub.agentClient(route.provider);
    return client ? { ...route, client } : null;
  }

  isBusy(userId: string): boolean {
    return this.busy.has(userId);
  }

  private toolCtx(
    userId: string,
    profile: OnboardingProfile,
    health?: HealthSnapshot,
    clock?: ClientClock,
  ): ToolCtx {
    return {
      userId,
      profile,
      health,
      clock,
      plans: this.plans,
      weather: this.weather,
      releaseSync: this.releaseSync,
      overrides: this.overrides,
      releases: this.releases,
      todos: this.todos,
      reminders: this.reminders,
      trackedMedia: this.trackedMedia,
      profiles: this.profiles,
      pursuits: this.pursuitsSvc,
      rhythms: this.rhythms,
      gameClassifier: this.gameClassifier,
      exams: this.exams,
      projects: this.projectsSvc,
      mediaSearch: this.media,
      trackers: this.trackersSvc,
      focus: this.focusSvc,
      // Only ACCEPTED friends are resolvable by name: letting a pending edge
      // answer would leak that a name was recognised.
      ...(this.socialSvc
        ? {
            social: {
              listFriends: async (uid: string) =>
                (await this.socialSvc!.friends(uid))
                  .filter((edge) => edge.status === 'accepted')
                  .map((edge) => ({ id: edge.user.id, name: edge.user.name })),
              mutualAvailability: (
                uid: string,
                otherId: string,
                days?: number,
              ) => this.socialSvc!.availability(uid, otherId, days),
            },
          }
        : {}),
    };
  }

  async streamTurn(
    userId: string,
    message: string,
    res: Response,
    clock?: ClientClock,
    health?: HealthSnapshot,
    onboarding?: boolean,
    lookups?: boolean,
  ): Promise<void> {
    const send = (event: string, data: unknown) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    const sink: ChatSink = {
      emit: ({ type, ...data }) => send(type, data),
    };
    const route = await this.resolveRoute();
    if (!route) {
      send('error', { message: "Chatting with Pendi isn't set up here." });
      send('done', {});
      res.end();
      return;
    }
    this.busy.add(userId);
    let releaseTurn!: () => void;
    this.turnDone.set(userId, new Promise((r) => (releaseTurn = r)));
    try {
      const profile = await this.profiles.get(userId);
      if (!profile) {
        send('error', {
          message: 'Set up your profile first — then we can plan together.',
        });
        send('done', {});
        return;
      }
      // Web turns carry no snapshot — fall back to the synced one.
      const resolvedHealth =
        health ??
        (await this.healthSnapshots.get(userId).catch(() => null)) ??
        undefined;
      const ctx = this.toolCtx(userId, profile, resolvedHealth, clock);
      if (lookups) ctx.mediaSearch = this.hybridMediaSearch(userId, sink);
      const [history, context, budget] = await Promise.all([
        this.chatMessages.history(userId, HISTORY_LIMIT),
        buildContextBlock(ctx, clock, onboarding),
        // null = open-access / unlimited tier.
        (
          this.entitlement?.budgetSnapshot(userId) ?? Promise.resolve(null)
        ).catch(() => null),
      ]);
      // THIS turn's tokens, so the loop can stop before overshooting the rolling
      // budget — the request-start gate only saw pre-turn usage.
      let turnTokens = 0;
      await runChatTurn(message, {
        client: route.client,
        model: route.model,
        ctx,
        sink,
        context,
        history,
        persist: async ({ userText, assistantText, tools, raw }) => {
          const now = new Date().toISOString();
          await this.chatMessages.append(userId, {
            role: 'user',
            text: userText,
            tools: [],
            createdAt: now,
          });
          await this.chatMessages.append(userId, {
            role: 'assistant',
            text: assistantText,
            tools,
            raw,
            createdAt: new Date().toISOString(),
          });
        },
        onError: (err) =>
          this.logger.warn(`Chat turn failed: ${(err as Error).message}`),
        onModelCall: ({ ok, latencyMs, inputTokens, outputTokens }) => {
          turnTokens += (inputTokens ?? 0) + (outputTokens ?? 0);
          this.hub.recordUsage('chat', {
            provider: route.provider,
            model: route.model,
            ok,
            latencyMs,
            usage: { inputTokens, outputTokens },
            userId,
          });
        },
        beforeModelCall: budget
          ? () => budget.used + turnTokens < budget.budget
          : undefined,
        // OpenRouter takes its model-agnostic web plugin rather than the native
        // server tool: its /messages upstreams do not all accept one.
        webSearch: !this.webSearchEnabled
          ? false
          : route.provider === 'anthropic'
            ? 'native'
            : route.provider === 'openrouter'
              ? 'plugin'
              : false,
      });
    } finally {
      this.busy.delete(userId);
      this.turnDone.delete(userId);
      releaseTurn();
      res.end();
    }
  }

  /** Bounded so it never outlasts a proxy read-timeout. */
  private async awaitTurnIdle(userId: string): Promise<void> {
    const inflight = this.turnDone.get(userId);
    if (!inflight) return;
    await Promise.race([
      inflight,
      new Promise<void>((r) => setTimeout(r, 25_000)),
    ]);
  }

  /**
   * Keyed providers run here (they hold server secrets); the keyless slice is
   * delegated to the user's browser for its IP and rate buckets. A browser that
   * does not answer in time costs one extra server-side keyless pass — never a
   * stalled or thinner turn.
   */
  private hybridMediaSearch(userId: string, sink: ChatSink): MediaSearchPort {
    return {
      search: async (query, kind) => {
        const [keyed, client] = await Promise.all([
          this.media.searchKeyedOnly(query, kind),
          this.lookups.request(userId, sink, query, kind),
        ]);
        const keyless =
          client ?? (await this.media.searchKeylessOnly(query, kind));
        return {
          // Keyed first: on a title both halves find, TMDB's richer record wins.
          results: dedupeSearchResults([...keyed.results, ...keyless.results]),
          providers: [...new Set([...keyed.providers, ...keyless.providers])],
        };
      },
      // Server-side either way: only SEARCH needs the browser's IP.
      detail: (provider, externalId, kind) =>
        this.media.detail(provider, externalId, kind),
    };
  }

  /**
   * Commit ONE previewed change deterministically — no model call, so a per-card
   * Confirm writes a single form instead of a chat "yes" re-committing the whole
   * turn's batch. Deliberately NOT entitlement-gated: it is a form edit the user
   * could make by hand, so a lapsed trial can still confirm a pending preview.
   */
  async commitTool(
    userId: string,
    tool: string,
    input: Record<string, unknown>,
    clock?: ClientClock,
    health?: HealthSnapshot,
  ): Promise<{ summary: string; card?: ChatCard; planUpdated: boolean }> {
    const prev = this.commitLocks.get(userId) ?? Promise.resolve();
    const run = prev
      .catch(() => {})
      .then(() => this.runCommit(userId, tool, input, clock, health));
    const guard = run.catch(() => {});
    this.commitLocks.set(userId, guard);
    void guard.finally(() => {
      if (this.commitLocks.get(userId) === guard)
        this.commitLocks.delete(userId);
    });
    return run;
  }

  private async runCommit(
    userId: string,
    tool: string,
    input: Record<string, unknown>,
    clock?: ClientClock,
    health?: HealthSnapshot,
  ): Promise<{ summary: string; card?: ChatCard; planUpdated: boolean }> {
    // Only the mutating tools that PREVIEW may be committed this way. A read,
    // LLM or external tool reachable from here is an un-metered abuse path.
    if (!COMMITTABLE_TOOLS.has(tool))
      throw new Error('That change cannot be confirmed here.');
    await this.awaitTurnIdle(userId);
    const profile = await this.profiles.get(userId);
    if (!profile) throw new Error('Set up your profile first.');
    const resolvedHealth =
      health ??
      (await this.healthSnapshots.get(userId).catch(() => null)) ??
      undefined;
    const ctx = this.toolCtx(userId, profile, resolvedHealth, clock);
    // `commitInputFor` forces the tool's OWN write flag; a blind `confirm: true`
    // would clobber the `confirm` OBJECT some tools take and fail their schema.
    const outcome = await runLlmTool(tool, ctx, commitInputFor(tool, input));
    // Both, not either/or: the same title can sit in a picker AND a spoken-pick
    // preview. Best-effort — the write already landed.
    await this.chatMessages
      .settlePreview(
        userId,
        { tool, input },
        { summary: outcome.summary, card: outcome.card },
      )
      .catch((err) =>
        this.logger.warn(`settlePreview failed: ${(err as Error).message}`),
      );
    await this.chatMessages
      .settlePickerItem(userId, { tool, input })
      .catch((err) =>
        this.logger.warn(`settlePickerItem failed: ${(err as Error).message}`),
      );
    return {
      summary: outcome.summary,
      card: outcome.card,
      planUpdated: !!outcome.mutatedDate,
    };
  }

  /**
   * The mirror of {@link commitTool}. Idempotent, and touches only the chat
   * message rather than the profile, so it needs no commit lock.
   */
  async dismissTool(
    userId: string,
    tool: string,
    input: Record<string, unknown>,
  ): Promise<void> {
    await this.awaitTurnIdle(userId);
    await this.chatMessages.dismissPreview(userId, { tool, input });
  }
}
