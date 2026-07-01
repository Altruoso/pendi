<script lang="ts">
	import { onMount, onDestroy, tick } from 'svelte';
	import { resolve } from '$app/paths';
	import { marked } from 'marked';
	import DOMPurify from 'dompurify';
	import { toast } from 'svelte-sonner';
	import type { ChatToolUse } from '@pendi/types';
	import { Button } from '@pendi/ui/button';
	import { Textarea } from '@pendi/ui/textarea';
	import {
		Sparkles,
		ChevronLeft,
		Send,
		Square,
		Trash2,
		Wrench,
		Check,
		CalendarCheck,
		Mic
	} from '@lucide/svelte';
	import { createDictation, type DictationController } from '$lib/voice/dictation.svelte.js';
	import DictationErrorDialog from '$lib/voice/dictation-error-dialog.svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { api } from '$lib/api.js';
	import { runtime } from '$lib/runtime.js';
	import { auth, isLoggedInOrLocal } from '$lib/auth.svelte.js';
	import { bumpPlanSignal } from '$lib/plan-signal.svelte.js';
	import { health } from '$lib/health.svelte.js';

	type Bubble = {
		role: 'user' | 'assistant';
		text: string;
		tools: ChatToolUse[];
		pendingTool?: string | null;
		planUpdated?: boolean;
	};

	let view = $state<'auth' | 'guest' | 'unavailable' | 'ready'>('auth');
	let bubbles = $state<Bubble[]>([]);
	let draft = $state('');
	let streaming = $state(false);
	let abort: AbortController | null = null;
	let scroller = $state<HTMLElement | null>(null);

	// Speak-to-dictate: fills the composer; degrades to plain typing where the
	// Web Speech API is absent or blocked (e.g. most mobile WebViews).
	let dictation = $state<DictationController | null>(null);
	let dictationInterim = $state(''); // live partial transcript, shown as a hint
	let dictationErrorOpen = $state(false);
	let dictationErrorCode = $state('');
	const dictating = $derived(dictation?.state === 'listening');
	const dictateAvailable = $derived(!!dictation && dictation.state !== 'unsupported');
	const dictationNative = $derived(!!dictation?.native);

	/** Append a finalized phrase to whatever's in the draft (never clobbers it). */
	function appendDictation(base: string, delta: string): string {
		const t = delta.trim();
		if (!t) return base;
		if (!base) return t;
		return /\s$/.test(base) ? base + t : base + ' ' + t;
	}
	function toggleDictation() {
		if (!dictation) return;
		if (dictation.state === 'listening') dictation.stop();
		else dictation.start();
	}
	onDestroy(() => dictation?.dispose());

	const SUGGESTIONS = [
		'My class runs 9–11 tonight — fix my evening',
		"It's pouring outside, what about my run?",
		"What's releasing this week — and when can I watch?",
		'Move my reading to after dinner from now on',
		'I have a surprise meeting at 3pm tomorrow for an hour'
	];

	const render = (text: string) =>
		DOMPurify.sanitize(marked.parse(text, { async: false }) as string);

	async function scrollDown() {
		await tick();
		scroller?.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' });
	}

	async function send(text?: string) {
		const message = (text ?? draft).trim();
		if (!message || streaming) return;
		dictation?.stop();
		draft = '';
		bubbles = [
			...bubbles,
			{ role: 'user', text: message, tools: [] },
			{ role: 'assistant', text: '', tools: [], pendingTool: null }
		];
		void scrollDown();
		streaming = true;
		abort = new AbortController();
		const patch = (fn: (b: Bubble) => Bubble) => {
			bubbles = bubbles.map((b, i) => (i === bubbles.length - 1 ? fn(b) : b));
		};
		try {
			for await (const ev of api.chatStream(message, abort.signal, health.snapshotForPlanning())) {
				if (ev.type === 'text') {
					patch((b) => ({ ...b, text: b.text + ev.delta }));
					void scrollDown();
				} else if (ev.type === 'tool_start') {
					patch((b) => ({ ...b, pendingTool: ev.name }));
				} else if (ev.type === 'tool_result') {
					patch((b) => ({
						...b,
						pendingTool: null,
						tools: [...b.tools, { name: ev.name, summary: ev.summary }]
					}));
					void scrollDown();
				} else if (ev.type === 'plan_updated') {
					patch((b) => ({ ...b, planUpdated: true }));
					bumpPlanSignal();
					toast.success('Plan updated — Today reflects the change.');
				} else if (ev.type === 'error') {
					patch((b) => ({ ...b, text: b.text || ev.message }));
				}
			}
		} catch (err) {
			if ((err as Error).name !== 'AbortError') {
				patch((b) => ({ ...b, text: b.text || "Couldn't reach Pendi just now." }));
			}
		} finally {
			streaming = false;
			abort = null;
			patch((b) => ({ ...b, pendingTool: null }));
			void scrollDown();
		}
	}

	function stop() {
		abort?.abort();
	}

	async function clearAll() {
		try {
			await api.clearChat();
			bubbles = [];
		} catch {
			toast.error("Couldn't clear the conversation.");
		}
	}

	onMount(async () => {
		// Pick the dictation backend (native STT bridge → Web Speech → none).
		dictation = createDictation(
			(delta) => {
				draft = appendDictation(draft, delta);
				void scrollDown();
			},
			(interim) => (dictationInterim = interim),
			({ code }) => {
				dictationErrorCode = code;
				dictationErrorOpen = true;
			}
		);
		// Deep links may pre-fill the composer (?draft=… from the Goals tab —
		// "find a slot", "plan a finish push"). Never auto-send: the user reads,
		// edits, and decides.
		const prefill = page.url.searchParams.get('draft');
		if (prefill) {
			draft = prefill;
			void goto(page.url.pathname, { replaceState: true, keepFocus: true });
		}
		await auth.restore();
		// On-device chat runs in-process against the user's BYOK key — never a
		// signed-in account. Let a local profile through to the capability check,
		// which surfaces the "add your Anthropic key" branch when no key is set.
		if (!isLoggedInOrLocal()) {
			view = 'guest';
			return;
		}
		try {
			const caps = await api.getChatCapabilities();
			if (!caps.available) {
				view = 'unavailable';
				return;
			}
			const history = await api.getChatHistory();
			bubbles = history.map((m) => ({
				role: m.role,
				text: m.text,
				tools: m.tools
			}));
			view = 'ready';
			void scrollDown();
		} catch {
			view = 'unavailable';
		}
	});
</script>

<!-- Fixed-height pane: the composer clears the bottom system bar via its own
     safe-area padding (--safe-area-inset-bottom), so NO pb-28 here — that
     double-counted the inset and pushed the input ~7rem too high. -->
<main
	class="mx-auto flex h-[calc(100dvh-1rem-env(safe-area-inset-top))] max-w-2xl flex-col px-5 pt-6"
>
	<!-- Back to the unified chat list. -->
	<header class="mb-3 flex items-center gap-2">
		<a
			href={resolve('/chat')}
			aria-label="Back to chats"
			class="flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted"
		>
			<ChevronLeft class="size-5" />
		</a>
		<div
			class="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary"
		>
			<Sparkles class="size-4" />
		</div>
		<div class="min-w-0 flex-1">
			<h1 class="font-display text-lg font-semibold tracking-tight">Pendi</h1>
			<p class="truncate text-xs text-muted-foreground">Your day-planning companion</p>
		</div>
		{#if view === 'ready' && bubbles.length}
			<Button variant="ghost" size="sm" class="gap-1.5 text-xs" onclick={clearAll}>
				<Trash2 class="size-3.5" /> Clear
			</Button>
		{/if}
	</header>

	{#if view === 'auth'}
		<div class="flex flex-1 items-center justify-center">
			<div class="size-8 animate-pulse rounded-full bg-muted"></div>
		</div>
	{:else if view === 'guest'}
		<div class="flex flex-1 flex-col items-center justify-center text-center">
			<Sparkles class="size-8 text-muted-foreground" />
			<h2 class="mt-3 font-display text-xl font-semibold tracking-tight">Chat with Pendi</h2>
			<p class="mt-2 max-w-sm text-sm text-muted-foreground">
				Tell Pendi what changed — it adjusts your day for you.
			</p>
			<Button class="mt-6" href="/login">Log in</Button>
		</div>
	{:else if view === 'unavailable'}
		<div class="flex flex-1 flex-col items-center justify-center text-center">
			<Sparkles class="size-8 text-muted-foreground" />
			<h2 class="mt-3 font-display text-xl font-semibold tracking-tight">Chat with Pendi</h2>
			{#if runtime.mode() === 'on-device'}
				<p class="mt-2 max-w-sm text-sm text-muted-foreground">
					On-device chat needs your own Anthropic key — the deterministic planner already works
					without it. Add a key under Advanced settings to turn the chat on.
				</p>
				<Button class="mt-6" href="/settings/advanced">Open Advanced settings</Button>
			{:else}
				<p class="mt-2 max-w-sm text-sm text-muted-foreground">
					This server doesn't have an AI key configured yet — the deterministic planner still works
					everywhere else. Set <code class="rounded bg-muted px-1">ANTHROPIC_API_KEY</code> to turn the
					chat on.
				</p>
			{/if}
		</div>
	{:else if view === 'ready'}
		<div bind:this={scroller} class="flex-1 space-y-4 overflow-y-auto pb-4">
			{#if bubbles.length === 0}
				<div class="flex h-full flex-col items-center justify-center gap-4 text-center">
					<Sparkles class="size-7 text-muted-foreground" />
					<p class="max-w-xs text-sm text-muted-foreground">
						Life happened? Say it like you'd tell a friend.
					</p>
					<div class="flex max-w-md flex-wrap justify-center gap-2">
						{#each SUGGESTIONS as s (s)}
							<button
								type="button"
								class="rounded-full border px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
								onclick={() => send(s)}
							>
								{s}
							</button>
						{/each}
					</div>
				</div>
			{/if}

			{#each bubbles as b, i (i)}
				{#if b.role === 'user'}
					<div class="flex justify-end">
						<div class="max-w-[85%] rounded-2xl rounded-br-md bg-primary/10 px-4 py-2.5 text-sm">
							{b.text}
						</div>
					</div>
				{:else}
					<div class="flex justify-start">
						<div class="max-w-[90%] space-y-2">
							{#if b.text}
								<div
									class="prose-sm rounded-2xl rounded-bl-md border bg-card px-4 py-2.5 text-sm leading-relaxed [&_li]:my-0.5 [&_p]:my-1 [&_ul]:my-1 [&_ul]:pl-4"
								>
									<!-- eslint-disable-next-line svelte/no-at-html-tags — model output sanitized via DOMPurify -->
									{@html render(b.text)}
								</div>
							{/if}
							{#each b.tools as t, ti (ti)}
								<div
									class="flex items-center gap-1.5 rounded-full border bg-muted/40 px-2.5 py-1 text-xs text-muted-foreground"
								>
									<Check class="size-3 text-primary" />
									{t.summary}
								</div>
							{/each}
							{#if b.pendingTool}
								<div
									class="flex items-center gap-1.5 rounded-full border bg-muted/40 px-2.5 py-1 text-xs text-muted-foreground"
								>
									<Wrench class="size-3 animate-pulse" />
									Working on it…
								</div>
							{/if}
							{#if b.planUpdated}
								<a
									href={resolve('/')}
									class="flex w-fit items-center gap-1.5 rounded-full border border-primary/40 bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary"
								>
									<CalendarCheck class="size-3" /> Plan updated — view Today
								</a>
							{/if}
							{#if !b.text && !b.tools.length && !b.pendingTool && streaming && i === bubbles.length - 1}
								<div class="rounded-2xl rounded-bl-md border bg-card px-4 py-2.5">
									<span class="inline-flex gap-1">
										<span class="size-1.5 animate-bounce rounded-full bg-muted-foreground/60"
										></span>
										<span
											class="size-1.5 animate-bounce rounded-full bg-muted-foreground/60 [animation-delay:120ms]"
										></span>
										<span
											class="size-1.5 animate-bounce rounded-full bg-muted-foreground/60 [animation-delay:240ms]"
										></span>
									</span>
								</div>
							{/if}
						</div>
					</div>
				{/if}
			{/each}
		</div>

		{#if dictating}
			<p class="px-1 pb-1 text-xs text-muted-foreground" aria-live="polite">
				<span class="font-medium text-primary">Listening…</span>
				{#if dictationInterim}<span class="italic"> {dictationInterim}</span>{/if}
				<span class="opacity-70">
					{dictationNative
						? ' · transcribed by your device’s speech service'
						: ' · your browser may transcribe audio in the cloud'}</span
				>
			</p>
		{/if}
		<form
			class="flex items-end gap-2 border-t pt-3"
			style="padding-bottom: max(var(--kb-inset-bottom, 0px), var(--safe-area-inset-bottom, env(safe-area-inset-bottom)))"
			onsubmit={(e) => {
				e.preventDefault();
				void send();
			}}
		>
			<Textarea
				bind:value={draft}
				placeholder="My class runs till 11 tonight…"
				rows={1}
				class="max-h-32 min-h-11 flex-1 resize-none"
				disabled={streaming}
				onkeydown={(e) => {
					if (e.key === 'Enter' && !e.shiftKey) {
						e.preventDefault();
						void send();
					}
				}}
			/>
			{#if dictateAvailable}
				<Button
					type="button"
					variant={dictating ? 'default' : 'ghost'}
					size="icon"
					class={dictating ? 'shrink-0 animate-pulse' : 'shrink-0 text-muted-foreground'}
					onclick={toggleDictation}
					disabled={streaming}
					aria-pressed={dictating}
					aria-label={dictating
						? 'Stop dictation'
						: dictationNative
							? 'Dictate a message using your device’s speech recognition.'
							: 'Dictate a message. Audio may be sent to your browser’s speech service.'}
					title={dictationNative
						? 'Dictate a message using your device’s speech recognition.'
						: 'Dictate a message. Your browser may send audio to its speech service to transcribe it.'}
				>
					<Mic class="size-4" />
				</Button>
			{/if}
			{#if streaming}
				<Button type="button" variant="outline" size="icon" onclick={stop} aria-label="Stop">
					<Square class="size-4" />
				</Button>
			{:else}
				<Button type="submit" size="icon" disabled={!draft.trim()} aria-label="Send">
					<Send class="size-4" />
				</Button>
			{/if}
		</form>
	{/if}
</main>

<DictationErrorDialog
	bind:open={dictationErrorOpen}
	code={dictationErrorCode}
	native={dictationNative}
	onretry={() => dictation?.start()}
/>
