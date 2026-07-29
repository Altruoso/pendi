<script lang="ts">
	// The embeddable Pendi AI chat — the Life tab's default surface (goals.svelte
	// hosts it as the "Pendi" sub-tab). Extracted from the old /social/pendi page;
	// the page route now redirects here. It fills whatever flex column the host
	// gives it and owns its own scroll region, so the hosting page never scrolls.
	import { onDestroy, onMount, tick } from 'svelte';
	import { SvelteSet, SvelteURLSearchParams } from 'svelte/reactivity';
	import { wheelScrollX } from '$lib/wheel-scroll-x.js';
	import { resolve } from '$app/paths';
	import type { ResolvedPathname } from '$app/types';
	import { marked } from 'marked';
	import DOMPurify from 'dompurify';
	import { toast } from 'svelte-sonner';
	import type { ChatStreamEvent, ChatToolUse } from '@pendi/types';
	import { detectVideoEmbeds, toChatLookupResults } from '@pendi/types';
	import { keylessLineup, searchMedia } from '@pendi/media-providers';
	import { PendiAiError } from '@pendi/client';
	import { Button } from '@pendi/ui/button';
	import Loader from '@pendi/ui/loader';
	import { Textarea } from '@pendi/ui/textarea';
	import {
		Sparkles,
		Send,
		Square,
		Trash2,
		Wrench,
		CalendarCheck,
		CheckCheck,
		Mic,
		Clock3,
		ArrowDown,
		X
	} from '@lucide/svelte';
	import { createDictation, type DictationController } from '$lib/voice/dictation.svelte.js';
	import DictationErrorDialog from '$lib/voice/dictation-error-dialog.svelte';
	import AiUpsell from '$lib/components/billing/ai-upsell.svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { api } from '$lib/api.js';
	import { withSearch } from '$lib/resolve.js';
	import { runtime } from '$lib/runtime.js';
	import { auth, isLoggedInOrLocal } from '$lib/auth.svelte.js';
	import { subscription } from '$lib/subscription.svelte.js';
	import { bumpPlanSignal } from '$lib/plan-signal.svelte.js';
	import {
		bumpLifeSignal,
		TOOL_ANCHOR_FALLBACK,
		type LifeSignalKind
	} from '$lib/life-signal.svelte.js';
	import { requestLifeEdit } from '$lib/life-intent.svelte.js';
	import ToolCard from '$lib/components/pendi-cards/tool-card.svelte';
	import MessageEmbedCard from './message-embed.svelte';
	import { health } from '$lib/health.svelte.js';

	// `active` = this panel is the visible sub-tab. The host keeps the panel
	// mounted while hidden (streams survive tab switches), so the scroll pin
	// re-runs when it becomes visible again.
	// `suggestions` / `emptyHint` let a host (e.g. onboarding chat-fill) reframe the
	// empty state for its context; both default to the day-to-day Life copy.
	// `onboarding` tells the server to lead a first-run setup interview.
	let {
		active = true,
		suggestions,
		emptyHint,
		onboarding = false
	}: {
		active?: boolean;
		suggestions?: string[];
		emptyHint?: string;
		onboarding?: boolean;
	} = $props();

	type Bubble = {
		role: 'user' | 'assistant';
		text: string;
		tools: ChatToolUse[];
		pendingTool?: string | null;
		planUpdated?: boolean;
	};

	let view = $state<'auth' | 'guest' | 'unavailable' | 'upsell' | 'ready'>('auth');
	let bubbles = $state<Bubble[]>([]);
	let draft = $state('');
	// A warm "you've reached your Pendi AI limit" notice (429), with the reset
	// time when known. Distinct from the upsell — an entitled user is never upsold.
	let quotaNotice = $state<string | null>(null);

	// A preview card is interactive only while it's the latest, unanswered one:
	// once the user replies (a user bubble lands after it) the preview is settled,
	// so a reloaded/older preview renders read-only and can't double-commit.
	const lastUserIndex = $derived.by(() => {
		for (let k = bubbles.length - 1; k >= 0; k--) if (bubbles[k].role === 'user') return k;
		return -1;
	});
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

	// The chat is the Life tab's control surface: lead with anchor management,
	// keep a couple of day-rescue prompts. A host can override these (onboarding).
	const DEFAULT_SUGGESTIONS = [
		'Add a gym commitment Mon and Wed, 7 to 8am',
		'Track a show I want to watch',
		'My class runs 9–11 tonight, fix my evening',
		'Set up prep for an exam I have coming',
		"It's pouring outside, what about my run?"
	];
	const shownSuggestions = $derived(suggestions ?? DEFAULT_SUGGESTIONS);
	const shownHint = $derived(
		emptyHint ?? "Your life, one conversation away. Say it like you'd tell a friend."
	);

	// ── Suggestion rail ──────────────────────────────────────────────────────
	// Discovery shouldn't end after the first message: once a conversation is
	// going, a slim dismissible rail keeps a few doors visible above the
	// composer. While a preview awaits a decision it swaps to tweak-shaped
	// prompts. Dismissal is per-session — the rail returns next visit.
	const ONGOING_SUGGESTIONS = [
		'What does the rest of my day look like?',
		'Find me a calm 20 minutes',
		'Add a reminder for tomorrow',
		'Track a show I want to watch',
		'Help me wind down tonight'
	];
	const PREVIEW_SUGGESTIONS = [
		'Move it a little earlier',
		'Make it shorter',
		'Change the days',
		'How does this fit my day?'
	];
	let railDismissed = $state(false);
	const pendingPreviewCount = $derived(
		bubbles.length ? livePreviewIndices(bubbles.length - 1).length : 0
	);
	const railSuggestions = $derived(
		pendingPreviewCount ? PREVIEW_SUGGESTIONS : (suggestions ?? ONGOING_SUGGESTIONS)
	);

	const render = (text: string) =>
		DOMPurify.sanitize(marked.parse(text, { async: false }) as string);

	// The page host — only matters for Twitch/Kick's `parent=` requirement; the
	// common video providers ignore it, so the SSR fallback is harmless.
	const embedHost = typeof location !== 'undefined' ? location.hostname : 'localhost';

	// ── Scroll anchoring ─────────────────────────────────────────────────────
	// A stream appends several times a second; yanking the view down each time
	// makes re-reading impossible. Auto-follow only while the reader is pinned
	// near the bottom; when they scroll up, new content raises a quiet
	// "New reply" pill instead of stealing their place.
	let pinned = $state(true);
	let unseen = $state(false);
	let lastScrollTop = 0;

	function nearBottom(): boolean {
		const el = scroller;
		if (!el) return true;
		return el.scrollHeight - el.scrollTop - el.clientHeight <= 80;
	}

	// Only an UPWARD move unpins: a smooth auto-scroll can lag a fast stream
	// past the threshold, and content growth alone must never count as the
	// reader leaving the bottom.
	function onScrollerScroll() {
		const el = scroller;
		if (!el) return;
		const up = el.scrollTop < lastScrollTop - 1;
		lastScrollTop = el.scrollTop;
		if (nearBottom()) {
			pinned = true;
			unseen = false;
		} else if (up) {
			pinned = false;
		}
	}

	/** Focusing the composer re-pins: scroll now, and once more after the
	 *  keyboard inset settles (its animation shrinks the scroller AFTER the
	 *  focus event, which would otherwise leave the newest message hidden). */
	function onComposerFocus() {
		void scrollDown({ force: true });
		setTimeout(() => void scrollDown({ force: true }), 350);
	}

	/** Follow the newest message. `force` re-pins first (a user action asked
	 *  for the bottom); `arrived` marks genuinely new content, which surfaces
	 *  the pill while the reader is scrolled up re-reading. */
	async function scrollDown(opts: { force?: boolean; arrived?: boolean } = {}) {
		if (opts.force) {
			pinned = true;
			unseen = false;
		} else if (!pinned) {
			if (opts.arrived) unseen = true;
			return;
		}
		await tick();
		scroller?.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' });
	}

	// The keyless, CORS-open provider slice (AniList / TVmaze / Open Library),
	// built once on first delegated lookup. TMDB/IGDB secrets never reach here.
	let lookupProviders: ReturnType<typeof keylessLineup> | null = null;

	/** Answer a mid-turn `lookup` stream event: the server delegated a keyless
	 *  media search to THIS browser (our IP, our rate-limit bucket). On any
	 *  failure post an empty answer so the turn falls back server-side at once
	 *  instead of waiting out the broker timeout. */
	async function answerLookup(ev: Extract<ChatStreamEvent, { type: 'lookup' }>) {
		try {
			lookupProviders ??= keylessLineup();
			const res = await searchMedia(lookupProviders, ev.query, ev.kind);
			await api.postChatLookup({
				id: ev.id,
				// Shared sanitizer: the server REJECTS out-of-bounds rows outright,
				// so honest results must arrive pre-shaped to the strict schema.
				results: toChatLookupResults(res.results),
				providers: res.providers.slice(0, 8)
			});
		} catch {
			await api.postChatLookup({ id: ev.id, results: [], providers: [] }).catch(() => {});
		}
	}

	/** Warm "limit reached" copy for a 429. The budget is a rolling window, so it
	 *  frees up gradually (no single reset moment) — the copy says so honestly. */
	function limitMessage(err: PendiAiError): string {
		return err.usage
			? "You've reached your Pendi AI limit for now. It frees up gradually over the next few days as your recent use rolls off."
			: err.message || "You've reached your Pendi AI limit for now.";
	}

	async function send(text?: string) {
		const message = (text ?? draft).trim();
		if (!message || streaming) return;
		dictation?.stop();
		quotaNotice = null;
		draft = '';
		bubbles = [
			...bubbles,
			{ role: 'user', text: message, tools: [] },
			{ role: 'assistant', text: '', tools: [], pendingTool: null }
		];
		void scrollDown({ force: true });
		streaming = true;
		abort = new AbortController();
		const patch = (fn: (b: Bubble) => Bubble) => {
			bubbles = bubbles.map((b, i) => (i === bubbles.length - 1 ? fn(b) : b));
		};
		// Anchors this turn touched — bumped ONCE when the stream settles, so a
		// multi-tool turn triggers a single refetch per manual list, not N.
		const touched = new SvelteSet<LifeSignalKind>();
		try {
			for await (const ev of api.chatStream(
				message,
				abort.signal,
				health.snapshotForPlanning(),
				onboarding ? { onboarding: true } : undefined
			)) {
				if (ev.type === 'text') {
					patch((b) => ({ ...b, text: b.text + ev.delta }));
					void scrollDown({ arrived: true });
				} else if (ev.type === 'tool_start') {
					patch((b) => ({ ...b, pendingTool: ev.name }));
				} else if (ev.type === 'tool_result') {
					patch((b) => ({
						...b,
						pendingTool: null,
						tools: [
							...b.tools,
							{ name: ev.name, summary: ev.summary, ...(ev.card ? { card: ev.card } : {}) }
						]
					}));
					// Refresh the touched anchor's manual list. Prefer the tool-name
					// map (exhaustive, authoritative) and also honor a card's anchor,
					// so a live refresh never hinges on card emission.
					const byName = TOOL_ANCHOR_FALLBACK[ev.name];
					if (byName) touched.add(byName);
					// A picker card is search RESULTS — nothing was written yet, so no
					// list refresh (its taps bump the media signal individually).
					if (ev.card && ev.card.kind !== 'media_picker')
						touched.add(ev.card.kind === 'media' ? 'media' : ev.card.anchor);
					void scrollDown({ arrived: true });
				} else if (ev.type === 'lookup') {
					void answerLookup(ev);
				} else if (ev.type === 'plan_updated') {
					// During first-run setup there's no Today to view yet, so skip the
					// "view Today" link + toast (tapping it would just bounce off the gate).
					if (!onboarding) {
						patch((b) => ({ ...b, planUpdated: true }));
						bumpPlanSignal();
						toast.success('Plan updated. Today reflects the change.');
					}
				} else if (ev.type === 'error') {
					patch((b) => ({ ...b, text: b.text || ev.message }));
				}
			}
		} catch (err) {
			if (err instanceof PendiAiError) {
				if (err.isEntitlement) {
					// Entitlement lapsed (e.g. a trial ended mid-session) — swap the
					// whole surface to the warm upsell rather than an error bubble.
					void subscription.hydrate();
					view = 'upsell';
				} else {
					// Over the token budget / burst cap — an entitled user is NEVER
					// upsold; show a warm resets-soon notice inline.
					quotaNotice = limitMessage(err);
					patch((b) => ({ ...b, text: b.text || quotaNotice! }));
				}
			} else if ((err as Error).name !== 'AbortError') {
				patch((b) => ({ ...b, text: b.text || "Couldn't reach Pendi just now." }));
			}
		} finally {
			streaming = false;
			abort = null;
			patch((b) => ({ ...b, pendingTool: null }));
			bumpLifeSignal([...touched]);
			void scrollDown({ arrived: true });
		}
	}

	function stop() {
		abort?.abort();
	}

	// A previewed change committed or dismissed via its OWN card buttons, keyed
	// "<bubble>:<tool>" so settling one card never touches its siblings — the
	// whole point of the fix: a turn's other pending previews stay confirmable.
	let answeredCards = $state<Set<string>>(new Set());

	/** The live, still-pending preview cards in bubble `i` (committable ones only),
	 *  as their tool indices — drives per-turn "Confirm all". */
	function livePreviewIndices(i: number): number[] {
		const b = bubbles[i];
		if (!b || i <= lastUserIndex) return [];
		const out: number[] = [];
		b.tools.forEach((t, ti) => {
			if (
				t.card?.kind === 'preview' &&
				t.card.commit &&
				!t.card.dismissed &&
				!answeredCards.has(`${i}:${ti}`)
			)
				out.push(ti);
		});
		return out;
	}

	/** Commit ONE preview card: re-run just its tool with the write flag forced on,
	 *  through the commit endpoint — never a chat "yes", which re-commits EVERY
	 *  pending preview in the turn (the "one confirm added four entries" bug). Swaps
	 *  the card for its committed "done" form. Returns what to refresh so the caller
	 *  (single or batch) can bump signals + toast ONCE. Null if not committable. */
	async function commitCardCore(
		i: number,
		ti: number
	): Promise<{ planUpdated: boolean; kinds: LifeSignalKind[] } | { error: true } | null> {
		const card = bubbles[i]?.tools[ti]?.card;
		if (!card || card.kind !== 'preview' || !card.commit) return null;
		const key = `${i}:${ti}`;
		if (answeredCards.has(key)) return null; // a second click before the re-render hides it
		answeredCards = new SvelteSet(answeredCards).add(key); // optimistic: hide the buttons
		try {
			const res = await api.commitToolCard(card.commit);
			bubbles = bubbles.map((b, bi) =>
				bi !== i
					? b
					: {
							...b,
							tools: b.tools.map((t, tj) =>
								tj !== ti ? t : { ...t, summary: res.summary, card: res.card }
							)
						}
			);
			const kinds: LifeSignalKind[] = [];
			const byName = TOOL_ANCHOR_FALLBACK[card.commit.tool];
			if (byName) kinds.push(byName);
			if (res.card && res.card.kind !== 'media_picker')
				kinds.push(res.card.kind === 'media' ? 'media' : res.card.anchor);
			return { planUpdated: res.planUpdated, kinds };
		} catch {
			const next = new SvelteSet(answeredCards);
			next.delete(key);
			answeredCards = next; // let the user retry
			return { error: true };
		}
	}

	/** Bump the plan/Life signals for a batch of committed results, toasting once. */
	function reflectCommits(
		results: ({ planUpdated: boolean; kinds: LifeSignalKind[] } | { error: true } | null)[]
	) {
		const ok = results.filter(
			(r): r is { planUpdated: boolean; kinds: LifeSignalKind[] } => !!r && !('error' in r)
		);
		if (!onboarding && ok.some((r) => r.planUpdated)) {
			bumpPlanSignal();
			toast.success('Plan updated. Today reflects the change.');
		}
		const kinds = new SvelteSet<LifeSignalKind>();
		for (const r of ok) for (const k of r.kinds) kinds.add(k);
		if (kinds.size) bumpLifeSignal([...kinds]);
		if (results.some((r) => r && 'error' in r)) toast.error("Some couldn't be added. Try again.");
	}

	/** Confirm ONE preview via its card button. */
	async function confirmCard(i: number, ti: number) {
		const card = bubbles[i]?.tools[ti]?.card;
		// Legacy preview (persisted before commit payloads existed) — fall back to
		// the old conversational confirm.
		if (card?.kind === 'preview' && !card.commit) {
			void send('Yes, go ahead.');
			return;
		}
		reflectCommits([await commitCardCore(i, ti)]);
	}

	/** Confirm EVERY pending preview in a turn, one at a time (sequential so each
	 *  tool reads the profile after the previous write — no read-modify-write race),
	 *  then refresh once. This is the "yes to all" the user explicitly asks for. */
	async function confirmAll(i: number) {
		const results = [];
		for (const ti of livePreviewIndices(i)) results.push(await commitCardCore(i, ti));
		reflectCommits(results);
	}

	/** Dismiss ONE preview DURABLY: a preview never wrote anything, so there's
	 *  nothing to undo — but flag the stored card so a reopened or reloaded chat
	 *  shows it settled ("not done") instead of re-offering the buttons (the
	 *  mirror of a committed card's swap). Legacy cards (no commit) can't be
	 *  flagged server-side, so they stay a client-only hide. */
	function dismissCardCore(i: number, ti: number) {
		const card = bubbles[i]?.tools[ti]?.card;
		if (!card || card.kind !== 'preview') return;
		answeredCards = new SvelteSet(answeredCards).add(`${i}:${ti}`); // optimistic hide
		// Mark the card dismissed in place so it reads "Dismissed" at once and
		// survives a re-mount even before the server round-trip lands.
		bubbles = bubbles.map((b, bi) =>
			bi !== i
				? b
				: {
						...b,
						tools: b.tools.map((t, tj) =>
							tj !== ti || t.card?.kind !== 'preview'
								? t
								: { ...t, card: { ...t.card, dismissed: true } }
						)
					}
		);
		if (card.commit) void api.dismissToolCard(card.commit).catch(() => {});
	}

	/** Dismiss ONE preview via its card button. */
	function cancelCard(i: number, ti: number) {
		dismissCardCore(i, ti);
	}

	/** Add ONE picker tile: mark it Added optimistically (which also blocks a
	 *  double-tap), then commit through the same per-card endpoint a preview's
	 *  Confirm uses — track_media is idempotent server-side, and the server
	 *  marks the stored tile so a reload keeps the badge. Revert on failure. */
	async function pickMediaItem(i: number, ti: number, ii: number) {
		const card = bubbles[i]?.tools[ti]?.card;
		if (!card || card.kind !== 'media_picker') return;
		const item = card.items[ii];
		if (!item || item.added) return;
		const setAdded = (added: boolean) => {
			bubbles = bubbles.map((b, bi) =>
				bi !== i
					? b
					: {
							...b,
							tools: b.tools.map((t, tj) =>
								tj !== ti || t.card?.kind !== 'media_picker'
									? t
									: {
											...t,
											card: {
												...t.card,
												items: t.card.items.map((it, ik) => (ik !== ii ? it : { ...it, added }))
											}
										}
							)
						}
			);
		};
		setAdded(true);
		try {
			const res = await api.commitToolCard(item.commit);
			bumpLifeSignal(['media']);
			if (res.planUpdated && !onboarding) bumpPlanSignal();
			toast.success(`Added “${item.title}” to your library.`);
		} catch {
			setAdded(false);
			toast.error(`Couldn't add “${item.title}” — try again.`);
		}
	}

	/** Dismiss every pending preview in a turn at once. */
	function dismissAll(i: number) {
		for (const ti of livePreviewIndices(i)) dismissCardCore(i, ti);
	}

	async function clearAll() {
		try {
			await api.clearChat();
			bubbles = [];
		} catch {
			toast.error("Couldn't clear the conversation.");
		}
	}

	// Deep links pre-fill the composer (?draft=… from Today / exam prep / finish
	// push). Reactive, not onMount: those affordances now navigate same-route
	// (they live on the Life page this chat is embedded in), long after mount.
	// Never auto-send: the user reads, edits, and decides. Only the draft param
	// is consumed — ?tab= and friends survive.
	$effect(() => {
		const prefill = page.url.searchParams.get('draft');
		if (!prefill) return;
		draft = prefill;
		const params = new SvelteURLSearchParams(page.url.search);
		params.delete('draft');
		const qs = params.toString();
		// The browser's current pathname is base-path-resolved by definition.
		void goto(withSearch(page.url.pathname as ResolvedPathname, qs ? `?${qs}` : ''), {
			replaceState: true,
			keepFocus: true,
			noScroll: true
		});
	});

	// The panel can mount hidden (deep link to a sibling sub-tab), where the
	// scroller is unmeasurable — re-pin to the newest message when it shows.
	$effect(() => {
		if (!active || view !== 'ready') return;
		pinned = true;
		unseen = false;
		void tick().then(() => scroller?.scrollTo({ top: scroller.scrollHeight, behavior: 'auto' }));
	});

	// Entitlement can arrive WHILE the upsell is showing — a store purchase, an
	// access-code redeem, or a `subscription.changed` SSE re-hydrate all flip
	// `aiEntitled` true. Re-resolve the view in place so the chat replaces the
	// paywall without a page remount. loadChat sets view='ready', so the guard
	// stops this re-firing once resolved.
	$effect(() => {
		if (subscription.aiEntitled && view === 'upsell') void loadChat();
	});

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
		await auth.restore();
		// On-device chat runs in-process against the user's BYOK key — never a
		// signed-in account. Let a local profile through to the capability check,
		// which surfaces the "add your Anthropic key" branch when no key is set.
		if (!isLoggedInOrLocal()) {
			view = 'guest';
			return;
		}
		// Know the entitlement before deciding WHY the chat might be off, so an
		// unentitled hosted user gets the warm upsell (not the key-missing copy).
		await subscription.hydrate();
		await loadChat();
	});

	// Resolve capabilities + history into a view. Reused after an access-code
	// redeem in the upsell so the chat re-enters without a full page reload.
	async function loadChat() {
		try {
			const caps = await api.getChatCapabilities();
			if (!caps.available) {
				// A hosted user who simply isn't AI-entitled → warm upsell. A missing
				// server key (or self-hosted / on-device with no BYOK key) → teach copy.
				view =
					!subscription.aiEntitled && runtime.mode() !== 'on-device' ? 'upsell' : 'unavailable';
				return;
			}
			const history = await api.getChatHistory();
			bubbles = history.map((m) => ({
				role: m.role,
				text: m.text,
				tools: m.tools
			}));
			view = 'ready';
			void scrollDown({ force: true });
		} catch {
			view = 'unavailable';
		}
	}
</script>

<div class="flex min-h-0 flex-1 flex-col">
	{#if view === 'auth'}
		<div class="flex flex-1 items-center justify-center">
			<Loader />
		</div>
	{:else if view === 'guest'}
		<div class="flex flex-1 flex-col items-center justify-center text-center">
			<Sparkles class="size-8 text-muted-foreground" />
			<h2 class="mt-3 font-display text-xl font-semibold tracking-tight">Chat with Pendi</h2>
			<p class="mt-2 max-w-sm text-sm text-muted-foreground">
				Tell Pendi what changed. It adjusts your day and keeps your life in one place.
			</p>
			<Button class="mt-6" href="/login">Log in</Button>
		</div>
	{:else if view === 'upsell'}
		<!-- The upsell grew taller than a phone's chat column (glimpse + trial
		     timeline), so this branch SCROLLS: min-h-0 + overflow-y-auto with an
		     inner my-auto (a justify-center parent would clip the top and bottom
		     unscrollably), padded past the floating nav pill so the CTA and the
		     microcopy under it are always reachable. -->
		<div
			class="flex min-h-0 flex-1 flex-col overflow-y-auto px-2 [padding-bottom:calc(var(--sysnav-inset-bottom,0px)+0.75rem)]"
		>
			<div class="my-auto flex flex-col items-center py-2">
				<AiUpsell onRedeemed={() => void loadChat()} />
			</div>
		</div>
	{:else if view === 'unavailable'}
		<div class="flex flex-1 flex-col items-center justify-center text-center">
			<Sparkles class="size-8 text-muted-foreground" />
			<h2 class="mt-3 font-display text-xl font-semibold tracking-tight">Chat with Pendi</h2>
			{#if runtime.mode() === 'on-device'}
				<p class="mt-2 max-w-sm text-sm text-muted-foreground">
					On-device chat needs your own Anthropic key. The deterministic planner already works
					without it. Add a key under Advanced settings to turn the chat on.
				</p>
				<Button class="mt-6" href="/settings/advanced">Open Advanced settings</Button>
			{:else}
				<p class="mt-2 max-w-sm text-sm text-muted-foreground">
					This server doesn't have an AI key configured yet. The deterministic planner still works
					everywhere else. Set <code class="rounded bg-muted px-1">ANTHROPIC_API_KEY</code> to turn the
					chat on.
				</p>
			{/if}
		</div>
	{:else if view === 'ready'}
		{#if bubbles.length}
			<div class="flex justify-end pb-1">
				<Button variant="ghost" size="sm" class="gap-1.5 text-xs" onclick={clearAll}>
					<Trash2 class="size-3.5" /> Clear
				</Button>
			</div>
		{/if}
		<!-- The pill anchors to this wrapper, so it always floats just above
		     whatever sits below (rail, quota notice, composer) — including the
		     keyboard, whose inset grows the composer's padding. -->
		<div class="relative min-h-0 flex-1">
			<div
				bind:this={scroller}
				onscroll={onScrollerScroll}
				class="scroll-fade-y h-full space-y-4 overflow-y-auto pb-4 [--scroll-fade:1rem]"
			>
				{#if bubbles.length === 0}
					<div class="flex h-full flex-col items-center justify-center gap-4 text-center">
						<Sparkles class="size-7 text-muted-foreground" />
						<p class="max-w-xs text-sm text-muted-foreground">
							{shownHint}
						</p>
						<div class="flex max-w-md flex-wrap justify-center gap-2">
							{#each shownSuggestions as s (s)}
								<button
									type="button"
									class="inline-flex min-h-10 items-center rounded-full border px-3.5 py-1.5 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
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
						{@const embeds = b.text ? detectVideoEmbeds(b.text, embedHost) : []}
						<div class="flex flex-col items-end gap-2">
							<div
								data-slot="message-bubble"
								class="max-w-[85%] rounded-2xl rounded-br-md bg-primary/10 px-4 py-2.5 text-sm"
							>
								{b.text}
							</div>
							{#each embeds as e (e.embedUrl)}
								<div class="w-full max-w-sm">
									<MessageEmbedCard embed={e} />
								</div>
							{/each}
						</div>
					{:else}
						{@const pendingPreviews = livePreviewIndices(i)}
						<div class="flex justify-start">
							<div class="max-w-[90%] space-y-2">
								{#if b.text}
									{@const embeds = detectVideoEmbeds(b.text, embedHost)}
									<div
										data-slot="message-bubble"
										class="prose-sm rounded-2xl rounded-bl-md border bg-card px-4 py-2.5 text-sm leading-relaxed [&_li]:my-0.5 [&_p]:my-1 [&_ul]:my-1 [&_ul]:pl-4"
									>
										<!-- eslint-disable-next-line svelte/no-at-html-tags — model output sanitized via DOMPurify -->
										{@html render(b.text)}
									</div>
									<!-- A YouTube/video link Pendi mentions unfurls into a real player.
									     The iframe src is an allowlist-computed embed URL (never the raw
									     model text), so this is safe even though the prose came from the LLM. -->
									{#each embeds as e (e.embedUrl)}
										<div class="max-w-sm">
											<MessageEmbedCard embed={e} />
										</div>
									{/each}
								{/if}
								{#each b.tools as t, ti (ti)}
									<ToolCard
										tool={t}
										onEdit={requestLifeEdit}
										onConfirm={() => confirmCard(i, ti)}
										onCancel={() => cancelCard(i, ti)}
										onEditPreview={() => (draft = 'Actually, ')}
										onEditPreviewForm={(req) => {
											// The manual form takes over: settle the proposal so a
											// later Confirm can't overwrite the user's hand edits.
											dismissCardCore(i, ti);
											requestLifeEdit(req);
										}}
										onPickMedia={(ii) => pickMediaItem(i, ti, ii)}
										live={i > lastUserIndex && !answeredCards.has(`${i}:${ti}`)}
									/>
								{/each}
								{#if pendingPreviews.length >= 2}
									<!-- Only when a turn left several previews pending: confirm/dismiss the
									     whole batch in one tap (each still commits as its own form). -->
									<div class="flex flex-wrap items-center gap-2 pt-0.5">
										<Button
											size="sm"
											class="h-10 gap-1.5 px-3.5 text-xs"
											onclick={() => confirmAll(i)}
										>
											<CheckCheck class="size-3.5" /> Confirm all ({pendingPreviews.length})
										</Button>
										<Button
											size="sm"
											variant="ghost"
											class="h-10 px-3 text-xs text-muted-foreground"
											onclick={() => dismissAll(i)}
										>
											Dismiss all
										</Button>
									</div>
								{/if}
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
										<CalendarCheck class="size-3" /> Plan updated, view Today
									</a>
								{/if}
								{#if !b.text && !b.tools.length && !b.pendingTool && streaming && i === bubbles.length - 1}
									<div
										data-slot="message-bubble"
										class="rounded-2xl rounded-bl-md border bg-card px-4 py-2.5"
									>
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

			{#if unseen}
				<button
					type="button"
					class="absolute right-3 bottom-2 inline-flex min-h-10 items-center gap-1.5 rounded-full border bg-card px-3.5 text-xs font-medium shadow-md transition-colors hover:border-primary/40"
					onclick={() => void scrollDown({ force: true })}
				>
					<ArrowDown class="size-3.5 text-primary" /> New reply
				</button>
			{/if}
		</div>

		{#if bubbles.length && !streaming && !railDismissed}
			<!-- The rail scrolls sideways in one snap row; the x tucks it away for
			     the session. Hidden while a reply streams so it never competes. -->
			<div class="flex items-center gap-1 pt-1.5">
				<div
					use:wheelScrollX
					class="scroll-fade-x flex min-w-0 flex-1 snap-x gap-2 overflow-x-auto py-0.5 [--scroll-fade:1rem] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
				>
					{#each railSuggestions as s (s)}
						<button
							type="button"
							class="inline-flex min-h-10 shrink-0 snap-start items-center rounded-full border px-3.5 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
							onclick={() => send(s)}
						>
							{s}
						</button>
					{/each}
				</div>
				<Button
					variant="ghost"
					size="icon"
					class="size-10 shrink-0 text-muted-foreground"
					onclick={() => (railDismissed = true)}
					aria-label="Hide suggestions"
				>
					<X class="size-3.5" />
				</Button>
			</div>
		{/if}

		{#if quotaNotice}
			<div
				class="mb-2 flex items-start gap-2 rounded-xl border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground"
				aria-live="polite"
			>
				<Clock3 class="mt-0.5 size-3.5 shrink-0" />
				<span>{quotaNotice}</span>
			</div>
		{/if}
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
		<!-- The composer clears whichever bottom chrome is tallest: the keyboard,
		     the floating nav pill (--sysnav-inset-bottom is set only where the
		     pill shows), or the OS bar + a breath of padding. -->
		<form
			class="flex items-end gap-2 border-t pt-3"
			style="padding-bottom: max(var(--kb-inset-bottom, 0px), var(--sysnav-inset-bottom, 0px), calc(var(--safe-area-inset-bottom, env(safe-area-inset-bottom)) + 0.5rem))"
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
				onfocus={onComposerFocus}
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
</div>

<DictationErrorDialog
	bind:open={dictationErrorOpen}
	code={dictationErrorCode}
	native={dictationNative}
	onretry={() => dictation?.start()}
/>
