import {
	buildContextBlock,
	commitInputFor,
	COMMITTABLE_TOOLS,
	createBrowserAnthropic,
	HISTORY_LIMIT,
	runChatTurn,
	runLlmTool,
	type ChatSink
} from '@pendi/agent';
import type {
	ChatCapabilities,
	ChatCommitRequest,
	ChatCommitResult,
	ChatMessage,
	ChatStreamEvent,
	ClientClock,
	HealthSnapshot
} from '@pendi/types';
import type { PendiRepositories } from '@pendi/data';
import { byok } from '../byok.svelte';
import { LOCAL_USER, type LocalCore } from './local-core';
import { makeLocalToolCtx } from './local-tool-ctx';

type Engine = typeof import('@pendi/engine');

/** The user's wall clock (mirrors PendiClient). */
function clientClock(): ClientClock {
	const now = new Date();
	const pad = (n: number) => String(n).padStart(2, '0');
	return {
		localTime: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`,
		weekday: now.toLocaleDateString('en', { weekday: 'long' }),
		timezone: Intl.DateTimeFormat().resolvedOptions().timeZone
	};
}

/**
 * The on-device chat surface — the same four methods PendiClient exposes, but
 * the agentic loop (@pendi/agent) runs IN-PROCESS against the user's BYOK
 * Anthropic key + local repos instead of hitting the server. `chatStream`
 * bridges the loop's push-based event sink to the pull-based async generator
 * `chat.svelte` already consumes, so the UI is unchanged.
 */
export function makeLocalChat(
	repos: PendiRepositories,
	engine: Engine,
	core: LocalCore,
	fetchImpl: typeof globalThis.fetch
) {
	async function getChatCapabilities(): Promise<ChatCapabilities> {
		return { available: byok.hasChat, model: byok.hasChat ? byok.model : undefined };
	}

	function getChatHistory(): Promise<ChatMessage[]> {
		return repos.chatMessages.history(LOCAL_USER, HISTORY_LIMIT);
	}

	async function clearChat(): Promise<void> {
		await repos.chatMessages.clear(LOCAL_USER);
	}

	// The in-flight turn, if any. A turn persists its message (and preview cards)
	// only at stream end, so a commit/dismiss must run strictly after it —
	// settling earlier finds no stored card, silently no-ops, and a reload
	// re-offers the already-actioned preview. Mirrors the hosted ChatService.
	let turnInFlight: Promise<void> = Promise.resolve();

	async function* chatStream(
		message: string,
		signal?: AbortSignal,
		health?: HealthSnapshot
	): AsyncGenerator<ChatStreamEvent> {
		if (!byok.hasChat) {
			yield {
				type: 'error',
				message: 'Add your Anthropic key in Settings → Advanced to chat on-device.'
			};
			yield { type: 'done' };
			return;
		}
		const profile = await repos.profiles.get(LOCAL_USER);
		if (!profile) {
			yield { type: 'error', message: 'Set up your profile first — then we can plan together.' };
			yield { type: 'done' };
			return;
		}
		const resolvedHealth =
			health ?? (await repos.healthSnapshots.get(LOCAL_USER).catch(() => null)) ?? undefined;
		const clock = clientClock();
		const ctx = makeLocalToolCtx(repos, engine, core, profile, resolvedHealth, fetchImpl, clock);
		const [history, context] = await Promise.all([
			repos.chatMessages.history(LOCAL_USER, HISTORY_LIMIT),
			buildContextBlock(ctx, clock)
		]);
		const client = createBrowserAnthropic({ apiKey: byok.anthropic!, fetch: fetchImpl });

		// Bridge the loop's push-based ChatSink to this pull-based generator: the
		// loop emits onto a queue and a waiter resolves; we drain + yield until
		// the turn (which always ends on a `done` event) resolves.
		const queue: ChatStreamEvent[] = [];
		let wake: (() => void) | null = null;
		let finished = false;
		const sink: ChatSink = {
			emit: (ev) => {
				queue.push(ev as ChatStreamEvent);
				wake?.();
				wake = null;
			}
		};
		const turn = runChatTurn(message, {
			client,
			model: byok.model,
			ctx,
			sink,
			context,
			history,
			signal,
			// BYOK talks to Anthropic directly, so the native server-side
			// web_search tool applies (billed per search on the user's own key,
			// capped per turn inside the loop).
			webSearch: 'native',
			persist: async ({ userText, assistantText, tools, raw }) => {
				const now = new Date().toISOString();
				await repos.chatMessages.append(LOCAL_USER, {
					role: 'user',
					text: userText,
					tools: [],
					createdAt: now
				});
				await repos.chatMessages.append(LOCAL_USER, {
					role: 'assistant',
					text: assistantText,
					tools,
					raw,
					createdAt: new Date().toISOString()
				});
			}
		}).then(() => {
			finished = true;
			wake?.();
			wake = null;
		});
		turnInFlight = turn.catch(() => {});

		try {
			for (;;) {
				if (queue.length) {
					yield queue.shift()!;
					continue;
				}
				if (finished) break;
				await new Promise<void>((resolve) => {
					wake = resolve;
				});
			}
		} finally {
			await turn;
		}
	}

	/** Confirm one previewed change in-process: re-run its exact tool with confirm
	 *  forced on, so a per-card Confirm commits a single form (not the turn's
	 *  batch). No model call — just the deterministic tool against local repos. */
	// Serialize commits so rapid confirms (or a "Confirm all") don't race the
	// local profile read-modify-write and drop a write.
	let commitChain: Promise<unknown> = Promise.resolve();
	function commitToolCard(commit: ChatCommitRequest): Promise<ChatCommitResult> {
		const run = commitChain.catch(() => {}).then(() => runCommit(commit));
		commitChain = run.catch(() => {});
		return run;
	}

	async function runCommit(commit: ChatCommitRequest): Promise<ChatCommitResult> {
		if (!COMMITTABLE_TOOLS.has(commit.tool))
			throw new Error('That change cannot be confirmed here.');
		await turnInFlight;
		const profile = await repos.profiles.get(LOCAL_USER);
		if (!profile) throw new Error('Set up your profile first.');
		const health = (await repos.healthSnapshots.get(LOCAL_USER).catch(() => null)) ?? undefined;
		const ctx = makeLocalToolCtx(repos, engine, core, profile, health, fetchImpl, clientClock());
		// Force the tool's own write flag (apply:true for update_exam_plan, else
		// confirm:true) — a blind confirm:true would break that tool's schema.
		const outcome = await runLlmTool(commit.tool, ctx, commitInputFor(commit.tool, commit.input));
		// Settle the stored preview so a reload can't re-run it, and badge any
		// matching picker tile — both best-effort, mirroring the hosted service.
		await repos.chatMessages
			.settlePreview(LOCAL_USER, commit, { summary: outcome.summary, card: outcome.card })
			.catch(() => {});
		await repos.chatMessages.settlePickerItem(LOCAL_USER, commit).catch(() => {});
		return {
			summary: outcome.summary,
			card: outcome.card,
			planUpdated: !!outcome.mutatedDate
		};
	}

	/** Dismiss ONE preview durably — flag the stored card so a reopened/reloaded
	 *  chat shows it settled ("not done"). The mirror of commitToolCard; no model
	 *  call, no profile write, so it needs no serialization. */
	async function dismissToolCard(commit: ChatCommitRequest): Promise<void> {
		await turnInFlight;
		await repos.chatMessages.dismissPreview(LOCAL_USER, commit).catch(() => {});
	}

	/** Local mode never emits `lookup` stream events — the keyless providers
	 *  already run on-device — so the hosted callback is a structural no-op. */
	async function postChatLookup(): Promise<void> {}

	return {
		getChatCapabilities,
		getChatHistory,
		clearChat,
		chatStream,
		commitToolCard,
		dismissToolCard,
		postChatLookup
	};
}
