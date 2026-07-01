<script lang="ts">
	// The full-screen journal compose surface, opened from the "This day" widget
	// (the app routes `?journal=<date>`; today.svelte renders this over the hidden
	// board, like a widget detail). It loads the day's entry from the journal store,
	// hands the Markdown to the WYSIWYG editor, and autosaves every edit back through
	// the store (debounced + flush-on-hide) — no Save button. A subtle indicator
	// shows when the last change has settled.
	import JournalEditor from './journal-editor.svelte';
	import { journalState } from '../../journal-state.svelte.js';
	import { api } from '../../api.js';
	import { prefs } from '../../prefs.svelte.js';
	import { todosData } from '../../todos-data.svelte.js';
	import { DayContext, filterDayContext, releaseWindow } from '@pendi/widgets';
	import FeedArticleSheet from '../feed-article-sheet.svelte';
	import { Button } from '@pendi/ui/button';
	import type { FeedItem, MediaRelease, Reminder } from '@pendi/types';
	import {
		Check,
		LoaderCircle,
		NotebookPen,
		CalendarRange,
		ChevronLeft,
		ChevronRight,
		Eye,
		Pencil
	} from '@lucide/svelte';

	let {
		date,
		onClose,
		onNavigate
	}: { date: string; onClose: () => void; onNavigate?: (date: string) => void } = $props();

	/** The ISO date `n` days from the viewed one. UTC-noon anchor + whole-day ms math,
	 *  so it's tz-safe and needs no mutable Date instance. */
	function shiftDate(n: number): string {
		const ms = Date.parse(`${date}T12:00:00Z`) + n * 86_400_000;
		return new Date(ms).toISOString().slice(0, 10);
	}

	// The day's CONTEXT (the same "This day" digest the widget shows) alongside the
	// editor, so you write with the day in front of you. App-owned fetch (app-core
	// reaches the API client); rendered via the shared <DayContext> + filter so it
	// matches the widget exactly. Refetch on date change; to-dos come reactively
	// from the store, filtered in the derived (so editing one doesn't refetch).
	let ctxRaw = $state<{ reminders: Reminder[]; releases: MediaRelease[]; feedItems: FeedItem[] }>({
		reminders: [],
		releases: [],
		feedItems: []
	});
	let ctxLoading = $state(true);
	$effect(() => {
		const d = date;
		let alive = true;
		ctxLoading = true;
		void todosData.load();
		const win = releaseWindow(d);
		void Promise.all([
			api.getReminders().catch(() => [] as Reminder[]),
			api.getReleases(win.from, win.to).catch(() => [] as MediaRelease[]),
			api.getFeedItems({ limit: 80 }).catch(() => [] as FeedItem[])
		])
			.then(([reminders, releases, feedItems]) => {
				if (alive) ctxRaw = { reminders, releases, feedItems };
			})
			.finally(() => {
				if (alive) ctxLoading = false;
			});
		return () => {
			alive = false;
		};
	});
	const dayData = $derived(filterDayContext(date, { ...ctxRaw, todos: todosData.items }));

	// A reader item opened from the context rail — read here first (Open original ↗).
	let articleItem = $state<FeedItem | null>(null);

	// Capture the loaded content ONCE per date. It must be a frozen snapshot, NOT a
	// live `$derived` off the store: the editor autosaves through `journalState.update`
	// on every keystroke, so a live-derived `content` would feed each edit straight
	// back into the editor's `content` prop — an infinite update loop. After the first
	// capture, edits flow editor → store only; the editor owns its content.
	// Preview vs edit. An entry that already HAS content opens in PREVIEW (read the day
	// back, rendered); a new/empty one opens straight in EDIT. The header toggle flips
	// between them, and the editor renders read-only in preview (no toolbar) vs editable
	// in edit. Re-decided per date as you navigate days.
	let mode = $state<'preview' | 'edit'>('edit');

	let initialContent = $state<string | undefined>(undefined);
	// Which date `initialContent` was captured for. This is reactive `$state` (not a
	// plain `let`) on purpose: the render gate below reads it, so the editor stays
	// unmounted until we've captured THIS date's entry. That's what keeps a day's
	// journal locked to its own day — the editor loads `content` once on mount and
	// ignores later prop changes, so if the `{#key date}` block remounted while
	// `initialContent` still held the day we navigated away from, the new day's editor
	// would open (and then autosave) the previous day's text, and it would stick.
	let loadedFor = $state<string | undefined>(undefined);
	$effect(() => {
		if (loadedFor === date) return; // already captured — ignore our own autosave echoes
		const e = journalState.resolve(date); // subscribe to the store for this date
		if (e === undefined) return; // still loading — wait; never capture another day's content
		const md = e?.content ?? '';
		initialContent = md;
		mode = md.trim().length > 0 ? 'preview' : 'edit'; // existing entry → preview
		loadedFor = date;
	});
	// Show the skeleton until we've captured the CURRENT date's content. Gating on the
	// date (not on `initialContent === undefined`) means a day change unmounts the
	// editor immediately, so it can never remount carrying the prior day's snapshot.
	const loading = $derived(loadedFor !== date);

	const todayStr = new Date().toISOString().slice(0, 10);
	const label = $derived.by(() => {
		if (date === todayStr) return 'Today';
		const d = new Date(`${date}T00:00:00`);
		const diffDays = Math.round(
			(d.getTime() - new Date(`${todayStr}T00:00:00`).getTime()) / 86400000
		);
		if (diffDays === -1) return 'Yesterday';
		if (diffDays === 1) return 'Tomorrow';
		return d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
	});
	const fullDate = $derived(
		new Date(`${date}T00:00:00`).toLocaleDateString(undefined, {
			weekday: 'long',
			year: 'numeric',
			month: 'long',
			day: 'numeric'
		})
	);

	let saveState = $state<'idle' | 'saving' | 'saved'>('idle');
	let savedTimer: ReturnType<typeof setTimeout> | undefined;
	function handleChange(md: string): void {
		journalState.update(date, md);
		saveState = 'saving';
		clearTimeout(savedTimer);
		savedTimer = setTimeout(() => (saveState = 'saved'), 900);
	}
</script>

<!-- The Preview/Edit switch. Passed into the editor's toolbar (where there's room),
     so it sits next to the formatting buttons in edit mode and stays reachable in
     preview. An entry that already has content opens in Preview. -->
{#snippet modeToggle()}
	<div class="flex items-center rounded-lg bg-muted p-0.5" role="group" aria-label="View mode">
		<button
			type="button"
			aria-pressed={mode === 'preview'}
			title="Preview"
			onclick={() => (mode = 'preview')}
			class="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm"
		>
			<Eye class="size-3.5" />
			<span class="hidden sm:inline">Preview</span>
		</button>
		<button
			type="button"
			aria-pressed={mode === 'edit'}
			title="Edit"
			onclick={() => (mode = 'edit')}
			class="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm"
		>
			<Pencil class="size-3.5" />
			<span class="hidden sm:inline">Edit</span>
		</button>
	</div>
{/snippet}

<section
	class="mx-auto flex h-[75dvh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border bg-background"
	style="view-transition-name: journal-compose"
>
	<header class="flex shrink-0 items-center gap-2 border-b px-3 py-2.5">
		<!-- Back to the dashboard — same "Overview" affordance the widget detail pages use. -->
		<Button variant="ghost" size="sm" class="shrink-0 gap-1.5" onclick={onClose}>
			<ChevronLeft class="size-4" /> Overview
		</Button>
		<div class="min-w-0 flex-1">
			<div class="flex items-center gap-2">
				<NotebookPen class="size-4 shrink-0 text-primary" />
				<h1 class="truncate font-display text-base font-semibold tracking-tight">{label}</h1>
			</div>
			<p class="truncate text-xs text-muted-foreground">{fullDate}</p>
		</div>
		{#if saveState !== 'idle'}
			<span
				class="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground"
				aria-live="polite"
			>
				{#if saveState === 'saving'}
					<LoaderCircle class="size-3.5 animate-spin" /> Saving
				{:else}
					<Check class="size-3.5 text-primary" /> Saved
				{/if}
			</span>
		{/if}
		<!-- Step days right here — swaps the editor + this day's context together. -->
		<div class="flex shrink-0 items-center">
			<button
				type="button"
				class="flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
				aria-label="Previous day"
				title="Previous day"
				onclick={() => onNavigate?.(shiftDate(-1))}
			>
				<ChevronLeft class="size-5" />
			</button>
			<button
				type="button"
				class="flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
				aria-label="Next day"
				title="Next day"
				onclick={() => onNavigate?.(shiftDate(1))}
			>
				<ChevronRight class="size-5" />
			</button>
		</div>
	</header>

	<div class="flex min-h-0 flex-1 flex-col lg:flex-row">
		<!-- Editor (primary). On phone it sits below the context strip. -->
		<div class="order-2 min-h-0 flex-1 lg:order-1">
			{#if loading}
				<div class="space-y-3 p-5">
					<div class="h-5 w-2/3 animate-pulse rounded bg-muted/60"></div>
					<div class="h-5 w-full animate-pulse rounded bg-muted/60"></div>
					<div class="h-5 w-4/5 animate-pulse rounded bg-muted/60"></div>
				</div>
			{:else}
				<!-- Re-key on date: navigating days remounts the editor with that day's
				     entry (the TipTap instance owns its content, so a prop swap alone
				     wouldn't reload it). -->
				{#key date}
					<JournalEditor
						content={initialContent}
						editable={mode === 'edit'}
						onChange={handleChange}
						toolbarEnd={modeToggle}
					/>
				{/key}
			{/if}
		</div>

		<!-- The day's context: a right rail on desktop, a capped strip on phone. -->
		<aside
			class="order-1 max-h-56 shrink-0 overflow-auto border-b px-4 py-3 lg:order-2 lg:max-h-none lg:w-80 lg:border-b-0 lg:border-l"
		>
			<p
				class="mb-2 flex items-center gap-1.5 font-display text-sm font-semibold tracking-tight text-muted-foreground"
			>
				<CalendarRange class="size-4" /> This day
			</p>
			<DayContext
				data={dayData}
				cap={6}
				feedCap={Infinity}
				loading={ctxLoading}
				hour12={prefs.current.clock === '12h'}
				emptyText="Nothing on the calendar for this day."
				onOpenFeedItem={(it) => (articleItem = it)}
			/>
		</aside>
	</div>
</section>

<!-- A reader item opened from the rail — read here, with an "Open original" action. -->
<FeedArticleSheet bind:item={articleItem} />
