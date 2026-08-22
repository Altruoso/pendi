<script lang="ts">
	// The full-screen journal compose surface, opened from the "This day" widget via
	// `?journal=<date>`. Every edit autosaves back through the journal store, so
	// there is no Save button — only an indicator once the last change settles.
	import JournalEditor from './journal-editor.svelte';
	import { journalState } from '../../journal-state.svelte.js';
	import { api } from '../../api.js';
	import { prefs } from '../../prefs.svelte.js';
	import { todosData } from '../../todos-data.svelte.js';
	import { DayContext, filterDayContext, releaseWindow } from '@pendi/widgets';
	import FeedArticleSheet from '../feed-article-sheet.svelte';
	import { Button } from '@pendi/ui/button';
	import Loader from '@pendi/ui/loader';
	import { relativeDayLabel, type FeedItem, type MediaRelease, type Reminder } from '@pendi/types';
	import {
		Check,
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

	/** The ISO date `n` days from the viewed one. Anchored at UTC noon so whole-day
	 *  ms arithmetic stays timezone-safe. */
	function shiftDate(n: number): string {
		const ms = Date.parse(`${date}T12:00:00Z`) + n * 86_400_000;
		return new Date(ms).toISOString().slice(0, 10);
	}

	// The same "This day" digest the widget shows, beside the editor, so you write
	// with the day in front of you. To-dos come reactively from the store and are
	// filtered in the derived, so editing one doesn't refetch.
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

	let articleItem = $state<FeedItem | null>(null);

	// An entry that already HAS content opens in PREVIEW, a new one in EDIT, decided
	// afresh per date.
	let mode = $state<'preview' | 'edit'>('edit');

	// Captured ONCE per date, as a frozen snapshot rather than a live `$derived` off
	// the store: the editor autosaves on every keystroke, so a derived `content` would
	// feed each edit back into the editor's own prop — an infinite update loop.
	let initialContent = $state<string | undefined>(undefined);
	// Reactive `$state` rather than a plain `let` on purpose: the render gate below
	// reads it, so the editor stays unmounted until THIS date's entry is captured. The
	// editor loads `content` once on mount and ignores later prop changes, so a
	// `{#key date}` remount while this still held the previous day would open — and
	// then autosave — that day's text onto the new one, permanently.
	let loadedFor = $state<string | undefined>(undefined);
	$effect(() => {
		if (loadedFor === date) return; // already captured — ignore our own autosave echoes
		const e = journalState.resolve(date);
		if (e === undefined) return; // still loading — never capture another day's content
		const md = e?.content ?? '';
		initialContent = md;
		mode = md.trim().length > 0 ? 'preview' : 'edit';
		loadedFor = date;
	});
	// Gated on the DATE rather than on `initialContent === undefined`, so a day change
	// unmounts the editor immediately and it can never remount carrying the prior
	// day's snapshot.
	const loading = $derived(loadedFor !== date);

	const label = $derived(relativeDayLabel(date, { weekday: 'long' }));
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
					<Loader size="sm" /> Saving
				{:else}
					<Check class="size-3.5 text-primary" /> Saved
				{/if}
			</span>
		{/if}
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
		<div class="order-2 min-h-0 flex-1 lg:order-1">
			{#if loading}
				<div class="space-y-3 p-5">
					<div class="h-5 w-2/3 animate-pulse rounded bg-muted/60"></div>
					<div class="h-5 w-full animate-pulse rounded bg-muted/60"></div>
					<div class="h-5 w-4/5 animate-pulse rounded bg-muted/60"></div>
				</div>
			{:else}
				<!-- Re-key on date: the TipTap instance owns its content, so a prop swap alone
				     would not reload it. -->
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

<FeedArticleSheet bind:item={articleItem} />
