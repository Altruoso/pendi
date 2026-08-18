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

/** The chat route the hub resolved for this turn: which provider runs, on
 *  which model, through which Anthropic-compatible client. */
interface ChatRoute {
  provider: string;
  model: string;
  client: Anthropic;
}

/**
 * The hosted chat endpoint — a thin NestJS wrapper around @pendi/agent. It
 * wires its injected services into the runtime-agnostic `ToolCtx`, builds the
 * volatile context block, and bridges the agent's event sink to the exact
 * `event:/data:` SSE frames the client already consumes. The persona, context
 * builder, the 25 tools, and the agentic loop all live in @pendi/agent, shared
 * verbatim with the on-device (BYOK) path — so hosted behaviour can't drift.
 *
 * Provider + model + client come from the model hub per turn (admin-switchable,
 * ~15s cache): the loop itself speaks the Anthropic Messages API, which both
 * Anthropic (natively) and OpenRouter (its /messages compat endpoint) serve.
 */
@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);
  private readonly busy = new Set<string>();
  /** Per-user commit serialization — one preview commits at a time so parallel
   *  confirms don't race the profile read-modify-write. */
  private readonly commitLocks = new Map<string, Promise<unknown>>();
  /** The in-flight streaming turn per user. A turn persists its message (and
   *  preview cards) only at stream end, so a commit/dismiss that arrives
   *  mid-stream must wait for it — settling earlier finds no stored card,
   *  silently no-ops, and a reload re-offers the already-actioned preview. */
  private readonly turnDone = new Map<string, Promise<void>>();
  /** Automatic web lookups in chat (server-side search; billed per search on
   *  the provider). On by default — `PENDI_CHAT_WEB_SEARCH=off` is the
   *  kill-switch for cost-sensitive deployments. */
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
     *  title marked or dropped in chat moves this person's position in every
     *  comparison the row feeds, and the cue for that is issued by
     *  `TrackedMediaService`. Bound straight through as `trackedMedia`, so
     *  `mark_watched` and `untrack_media` reach the same announcement the app's
     *  own write paths do. */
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
    // Optional so unit/local constructions without the billing module still work;
    // when present it powers the mid-turn token-budget stop in `streamTurn`.
    @Optional() private readonly entitlement?: EntitlementService,
    // Optional for the same reason, and because `social` is the one port that
    // is genuinely allowed to be absent (see `ToolCtx.social`).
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

  /** The chat model, resolved live from the model hub (admin-overridable, ~15s
   *  cache). Undefined when no chat-capable provider is keyed. */
  async resolveModel(): Promise<string | undefined> {
    return (await this.resolveRoute())?.model;
  }

  /** The full chat route for a turn — provider, model, and the ready
   *  Anthropic-compatible client. Null when no chat provider is keyed. */
  private async resolveRoute(): Promise<ChatRoute | null> {
    const route = await this.hub.route('chat');
    if (!route) return null;
    const client = this.hub.agentClient(route.provider);
    return client ? { ...route, client } : null;
  }

  isBusy(userId: string): boolean {
    return this.busy.has(userId);
  }

  /** Wire the injected NestJS services into the shared `ToolCtx` port —
   *  they satisfy the port interfaces structurally, so no service edits. */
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
      // Adapted rather than passed straight through: SocialService answers the
      // app's shapes (a friend EDGE carries sharing flags and a status), and the
      // port wants the two facts a tool actually needs. Only ACCEPTED friends
      // are resolvable by name — a pending request is not somebody you can plan
      // with, and letting a half-formed edge answer would leak that a name was
      // recognised.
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

  /**
   * The agentic SSE turn. Bridges the agent's event sink to SSE and persists
   * the exchange via the chat-message repository; the loop itself lives in
   * @pendi/agent and is identical to the on-device path.
   */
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
    // Bridge the agent's transport-agnostic events to the SSE wire verbatim:
    // the event name IS the `type`; the rest of the object is the data.
    const sink: ChatSink = {
      emit: ({ type, ...data }) => send(type, data),
    };
    const route = await this.resolveRoute();
    if (!route) {
      send('error', { message: 'AI is not configured on this server.' });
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
      // A capable client runs the keyless media providers itself (its own IP,
      // per-user rate buckets) — the turn's search port becomes the hybrid.
      if (lookups) ctx.mediaSearch = this.hybridMediaSearch(userId, sink);
      const [history, context, budget] = await Promise.all([
        this.chatMessages.history(userId, HISTORY_LIMIT),
        buildContextBlock(ctx, clock, onboarding),
        // Start-of-turn budget snapshot; null = open-access / unlimited tier.
        (
          this.entitlement?.budgetSnapshot(userId) ?? Promise.resolve(null)
        ).catch(() => null),
      ]);
      // Accumulates THIS turn's tokens so the loop can stop before overshooting
      // the rolling budget (the request-start gate only saw pre-turn usage).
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
        // Meter each model call into the hub so chat shows up in the admin
        // dashboard, attributed to whichever provider the route resolved.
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
        // Stop before a continuation call that would cross the token budget.
        beforeModelCall: budget
          ? () => budget.used + turnTokens < budget.budget
          : undefined,
        // Provider-shaped web search: Anthropic-direct takes the native
        // server tool; OpenRouter takes their model-agnostic web plugin
        // (its /messages upstreams don't all accept Anthropic server tools).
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

  /** Wait (bounded — never past a proxy read-timeout) for the user's in-flight
   *  streaming turn, so a mid-stream commit/dismiss settles AFTER the turn
   *  persists its message instead of no-oping against a not-yet-written card. */
  private async awaitTurnIdle(userId: string): Promise<void> {
    const inflight = this.turnDone.get(userId);
    if (!inflight) return;
    await Promise.race([
      inflight,
      new Promise<void>((r) => setTimeout(r, 25_000)),
    ]);
  }

  /**
   * The hybrid mediaSearch port for one streaming turn: keyed providers
   * (TMDB/IGDB — server secrets) run here, while the keyless slice (AniList /
   * TVmaze / Open Library) is delegated to the user's browser via a `lookup`
   * stream event and answered on `POST /chat/lookup`. A browser that doesn't
   * answer in time (closed tab, old client) costs one extra server-side
   * keyless pass — never a stalled or thinner turn.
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
      // Detail stays server-side either way (keyed or keyless providers alike
      // answer a direct id lookup fine from here) — only search needs the
      // browser's IP for rate-bucket relief.
      detail: (provider, externalId, kind) =>
        this.media.detail(provider, externalId, kind),
    };
  }

  /**
   * Commit ONE previewed change deterministically — no model call. The client
   * hands back the exact tool + input a preview card carried; we force
   * confirm:true and run just that tool against the user's own ctx. This is how
   * a per-card Confirm writes a single form instead of a chat "yes" re-committing
   * the whole turn's batch. It's a form edit the user could also make by hand
   * (never an AI capability), so it isn't AI-gated — a lapsed trial can still
   * confirm a pending preview.
   */
  async commitTool(
    userId: string,
    tool: string,
    input: Record<string, unknown>,
    health?: HealthSnapshot,
  ): Promise<{ summary: string; card?: ChatCard; planUpdated: boolean }> {
    // Serialize a user's commits: two rapid Confirms (or a "Confirm all") must
    // not race on the profile read-modify-write — each tool does freshProfile →
    // save, so parallel commits would silently drop a write.
    const prev = this.commitLocks.get(userId) ?? Promise.resolve();
    const run = prev
      .catch(() => {})
      .then(() => this.runCommit(userId, tool, input, health));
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
    health?: HealthSnapshot,
  ): Promise<{ summary: string; card?: ChatCard; planUpdated: boolean }> {
    // Only the mutating tools that preview may be committed this way — never a
    // read/LLM/external tool (which would be an un-metered abuse path).
    if (!COMMITTABLE_TOOLS.has(tool))
      throw new Error('That change cannot be confirmed here.');
    // A confirm racing the still-streaming turn would write the data but settle
    // nothing (the card isn't stored yet) AND contend with the turn's own
    // profile writes — run strictly after the turn.
    await this.awaitTurnIdle(userId);
    const profile = await this.profiles.get(userId);
    if (!profile) throw new Error('Set up your profile first.');
    const resolvedHealth =
      health ??
      (await this.healthSnapshots.get(userId).catch(() => null)) ??
      undefined;
    const ctx = this.toolCtx(userId, profile, resolvedHealth);
    // commitInputFor forces the tool's OWN write flag (confirm:true, or apply:true
    // for update_exam_plan) — a blind confirm:true would clobber that tool's
    // `confirm` object and fail its schema.
    const outcome = await runLlmTool(tool, ctx, commitInputFor(tool, input));
    // Swap the stored preview for its committed form so a reload can't re-run
    // it, and badge any matching picker tile — both best-effort (the write
    // already landed either way), and both, not either/or: the same title can
    // sit in a picker AND a spoken-pick preview.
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
   * Dismiss ONE previewed change durably — the mirror of {@link commitTool}. No
   * model call and no write beyond flagging the stored card, so a reopened or
   * reloaded chat shows it settled ("not done") instead of re-offering Confirm.
   * Idempotent and touches only the chat message (never the profile), so it
   * needs no commit lock.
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
