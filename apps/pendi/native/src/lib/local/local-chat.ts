import {
	buildContextBlock,
	createBrowserAnthropic,
	HISTORY_LIMIT,
	runChatTurn,
	type ChatSink
} from '@pendi/agent';
import type { ChatCapabilities, ChatMessage, ChatStreamEvent, HealthSnapshot } from '@pendi/types';
import type { PendiRepositories } from '@pendi/data';
import { byok } from '../byok.svelte';
import { LOCAL_USER, type LocalCore } from './local-core';
import { makeLocalToolCtx } from './local-tool-ctx';

type Engine = typeof import('@pendi/engine');

/** The user's wall clock, shipped with the turn (mirrors PendiClient). */
function clientClock() {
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
		const ctx = makeLocalToolCtx(repos, engine, core, profile, resolvedHealth, fetchImpl);
		const [history, context] = await Promise.all([
			repos.chatMessages.history(LOCAL_USER, HISTORY_LIMIT),
			buildContextBlock(ctx, clientClock())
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

	return { getChatCapabilities, getChatHistory, clearChat, chatStream };
}
