<script lang="ts">
	// "This day" — a per-day digest: the reminders & deadlines, episode releases,
	// and reader items that land on the viewed date, plus a doorway into the day's
	// journal. Reminders/episodes/feeds are app-owned reads threaded through ctx
	// (the package can't reach the API client); the journal summary comes from the
	// journal store and "Write" opens the app's full-screen compose surface.
	//
	// Size-responsive via shapeOf(size): micro (tile) + strip (wide/banner) collapse
	// to a glanceable, tappable journal summary (no room for the lists); rail/card/
	// rich show the full digest with a height-aware per-section cap.
	import type { WidgetProps } from '../../types.js';
	import type { FeedItem, MediaRelease, PlanBlock, Reminder } from '@pendi/types';
	import { pixelDensity, shapeOf } from '../../sizes.js';
	import { resolvePrecision, windowFor, windowLabel } from '@pendi/ui/precision';
	import { FolderKanban, Hourglass, NotebookPen, PenLine } from '@lucide/svelte';
	import DayContext from './day-context.svelte';
	import { filterDayContext, releaseWindow } from './digest-data.js';

	let { ctx, editing, size }: WidgetProps = $props();

	let cw = $state(0);
	let ch = $state(0);
	const shape = $derived(shapeOf(size));
	const density = $derived(pixelDensity(cw, ch));
	// Per-section cap: the stacked shapes scroll, so be generous and let height decide.
	const cap = $derived(shape === 'rich' || shape === 'rail' ? 8 : density === 'expanded' ? 5 : 3);

	const todayStr = new Date().toISOString().slice(0, 10);
	const tense = $derived(ctx.isToday ? 'Today' : ctx.date < todayStr ? 'That day' : 'Coming up');

	// Async sources: refetch when the viewed date changes (the board persists across
	// day-nav, so the widget never remounts). Filtering (incl. reactive to-do
	// deadlines) happens in the derived below so editing a to-do doesn't refetch.
	let raw = $state<{ reminders: Reminder[]; releases: MediaRelease[]; feedItems: FeedItem[] }>({
		reminders: [],
		releases: [],
		feedItems: []
	});
	let loading = $state(false);
	// The date the CURRENT rows were fetched for — a day switch must show the
	// skeleton instead of the previous day's rows filtered to the new date;
	// same-day refetches keep the rows in place (no flash).
	let loadedFor = $state<string | null>(null);
	$effect(() => {
		const date = ctx.date;
		let alive = true;
		loading = true;
		const win = releaseWindow(date);
		void Promise.all([
			ctx.getReminders?.() ?? Promise.resolve([]),
			ctx.getReleases?.(win.from, win.to) ?? Promise.resolve([]),
			ctx.getFeedItems?.({ limit: 80 }) ?? Promise.resolve([])
		])
			.then(([reminders, releases, feedItems]) => {
				if (alive) {
					raw = { reminders, releases, feedItems };
					loadedFor = date;
				}
			})
			.catch(() => {
				if (alive) {
					raw = { reminders: [], releases: [], feedItems: [] };
					loadedFor = date;
				}
			})
			.finally(() => {
				if (alive) loading = false;
			});
		return () => {
			alive = false;
		};
	});

	const data = $derived(filterDayContext(ctx.date, { ...raw, todos: ctx.todos.items }));
	const journal = $derived(ctx.resolveJournal?.(ctx.date));

	// Project sessions get their own line: their time block is separate from
	// the rest of the day's obligations (ctx.plan is date-guarded upstream).
	const projectBlocks = $derived(
		(ctx.plan?.blocks ?? []).filter((b) => b.uid.startsWith('project-'))
	);
	const clockOf = (iso: string) => {
		const m = /T(\d{2}):(\d{2})/.exec(iso);
		if (!m) return '';
		const h = Number(m[1]);
		return ctx.hour12
			? `${((h + 11) % 12) + 1}:${m[2]} ${h < 12 ? 'am' : 'pm'}`
			: `${m[1]}:${m[2]}`;
	};
	// A project can be a passion project: its register is the person's own
	// declaration, so a leisure-tagged session gets a window here too rather than a
	// clock range (docs/WELLBEING_EVIDENCE.md §4.2 — the register selects the
	// vocabulary, never the activity).
	const minOf = (iso: string) => Number(iso.slice(11, 13)) * 60 + Number(iso.slice(14, 16));
	const spanOf = (b: PlanBlock) => {
		const start = minOf(b.start);
		const end = minOf(b.end);
		return { start, end: end >= start ? end : end + 1440 };
	};
	const rough = (b: PlanBlock) => resolvePrecision(b) === 'window';
	const roughLabel = (b: PlanBlock) => windowLabel(spanOf(b), windowFor(spanOf(b)));

	// Glanceable counts for the collapsed shapes.
	const remCount = $derived(data.reminders.length + data.dueTodos.length);
	const total = $derived(remCount + data.releases.length + data.feedItems.length);
	const summary = $derived(
		[
			remCount ? `${remCount} reminder${remCount > 1 ? 's' : ''}` : '',
			data.releases.length
				? `${data.releases.length} episode${data.releases.length > 1 ? 's' : ''}`
				: '',
			data.feedItems.length
				? `${data.feedItems.length} read${data.feedItems.length > 1 ? 's' : ''}`
				: ''
		]
			.filter(Boolean)
			.join(' · ')
	);
</script>

{#if shape === 'micro'}
	<!-- tile: a tappable journal doorway with a glanceable item count. -->
	<button
		bind:clientWidth={cw}
		bind:clientHeight={ch}
		type="button"
		class="flex h-full w-full flex-col items-center justify-center gap-1 overflow-hidden rounded-xl border p-2 text-center transition-colors hover:bg-muted/40"
		disabled={editing}
		onclick={() => ctx.openJournal?.(ctx.date)}
	>
		<NotebookPen class="size-5 text-primary" />
		{#if total > 0}
			<span class="font-display text-xl leading-none font-semibold tabular-nums">{total}</span>
		{/if}
		<span class="text-xs font-medium">This day</span>
	</button>
{:else if shape === 'strip'}
	<!-- wide/banner: one row — title + count summary, the whole row opens the journal. -->
	<button
		bind:clientWidth={cw}
		bind:clientHeight={ch}
		type="button"
		class="flex h-full w-full items-center gap-2.5 overflow-hidden rounded-xl border px-3 text-left transition-colors hover:bg-muted/40"
		disabled={editing}
		onclick={() => ctx.openJournal?.(ctx.date)}
	>
		<span class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
			<NotebookPen class="size-4 text-primary" />
		</span>
		<span class="min-w-0 flex-1">
			<span class="block font-display text-base font-semibold tracking-tight">This day</span>
			<span class="block truncate text-xs text-muted-foreground"
				>{summary || journal?.preview || `Write about ${tense.toLowerCase()}`}</span
			>
		</span>
		<PenLine class="size-4 shrink-0 text-muted-foreground" />
	</button>
{:else}
	<!-- rail / card / rich: header + the full digest + the journal footer. -->
	<section
		bind:clientWidth={cw}
		bind:clientHeight={ch}
		class="flex h-full w-full flex-col overflow-hidden rounded-xl border"
	>
		<div class="flex shrink-0 items-center gap-2.5 px-4 py-3">
			<span class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
				<NotebookPen class="size-4 text-primary" />
			</span>
			<span class="min-w-0 flex-1">
				<span class="block font-display text-base font-semibold tracking-tight">This day</span>
				<span class="block truncate text-xs text-muted-foreground">{tense}</span>
			</span>
		</div>

		<div class="min-h-0 flex-1 overflow-auto border-t px-4 py-3">
			{#if projectBlocks.length}
				<!-- Project time, listed apart: it's owed time with its own block. -->
				<div class="mb-3 space-y-1.5">
					<p class="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
						<FolderKanban class="size-3.5" /> Project time
					</p>
					<ul class="space-y-1">
						{#each projectBlocks as b (b.uid)}
							<li class="flex items-center gap-2 text-sm">
								<span class="min-w-0 flex-1 truncate">{b.title}</span>
								{#if rough(b)}
									<span
										class="flex shrink-0 items-center gap-1 text-[11px] whitespace-nowrap text-muted-foreground"
										title="Sometime in this stretch, not at a set time"
									>
										<Hourglass class="size-3" />{roughLabel(b)}
									</span>
								{:else}
									<span class="shrink-0 text-[11px] tabular-nums text-muted-foreground">
										{clockOf(b.start)}–{clockOf(b.end)}
									</span>
								{/if}
							</li>
						{/each}
					</ul>
				</div>
			{/if}
			<DayContext
				{data}
				{cap}
				{editing}
				loading={loading && loadedFor !== ctx.date}
				hour12={ctx.hour12}
				onOpenFeedItem={ctx.openFeedItem}
			/>
		</div>

		<!-- Journal doorway -->
		<button
			type="button"
			class="flex shrink-0 items-start gap-2.5 border-t px-4 py-3 text-left transition-colors hover:bg-muted/40"
			disabled={editing}
			onclick={() => ctx.openJournal?.(ctx.date)}
		>
			<PenLine class="mt-0.5 size-4 shrink-0 text-primary" />
			<span class="min-w-0 flex-1">
				{#if journal?.preview}
					<span class="line-clamp-2 text-sm text-foreground">{journal.preview}</span>
					<span class="text-xs text-muted-foreground">Edit your journal</span>
				{:else}
					<span class="block text-sm font-medium">Journal</span>
					<span class="text-xs text-muted-foreground">Write about {tense.toLowerCase()}</span>
				{/if}
			</span>
		</button>
	</section>
{/if}
