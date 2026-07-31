<script lang="ts">
	// "This day" — a per-day digest: the reminders & deadlines, project sessions,
	// episode releases and reader items that land on the viewed date, plus the
	// doorway into that day's journal. Reminders/episodes/feeds are app-owned
	// reads threaded through ctx (the package can't reach the API client); the
	// journal summary comes from the journal store and a tap opens the app's
	// full-screen compose surface.
	//
	// THE DENSITY MODEL. This is the widest-ranging widget on the board and it
	// used to render five labelled sections at every size above `strip`, which on
	// a 334 px phone block meant five half-sections behind a scrollbar. It now
	// ranks every item into ONE stream by decision value (`digest-rows.ts`) and
	// shows the top N that fit WHOLE, where N is what the box's own pixels pay
	// for (`rowsThatFit`) and nothing else. The kind travels with the row as a
	// labelled icon, so the section headers are gone without the information
	// going with them.
	//
	// Layout comes from the MEASURED box the shell hands us, never from the size
	// token: the same `tile` is 124 px on a 320 phone and 300 px on a 744 board,
	// where the old token-driven branch painted one number into 90,000 px².
	//
	//   nano/micro — one headline fact (the top-ranked kind's count) + its noun.
	//   strip      — the stream, compact metas, no journal line (no height for it).
	//   rail       — the stream with no meta column (124 px has no room beside a
	//                title) but TWO lines per row, because one line of a 100 px
	//                column is 11–17 characters — an ellipsis where the fact
	//                should be — plus a one-word journal doorway.
	//   card/rich  — the stream with its when/where column + the journal line;
	//                two columns once the box is two grid cells wide AND there
	//                are enough rows to fill both.
	//
	// And the rows SHARE THE BOX. Row count, row height and lines-per-row are all
	// shares of the pixels this box has, never numbers keyed to the tier: the same
	// `card` is a 264 px phone square and a 300 × 932 iPad-mini column, and a
	// ceiling that suits the first leaves half of the second blank between the
	// last row and the journal line (rule 6 — which the reach probe cannot see,
	// because a hole in the MIDDLE keeps the bounding box honest).
	//
	// WHAT THE TILE IS. One tap target, one meaning: the whole frame opens the
	// day's journal page, which renders the SAME day context in full (via
	// <DayContext>, `cap={6}`, the whole feed, every item openable). So everything
	// this tile drops is one tap away (DESIGN.md rule 4) and the body renders no
	// controls of its own — a `role="button"` frame must not wrap one, and a row
	// that opens an article on one tile and the journal on another is the coin
	// flip rule 8 forbids.
	import type { WidgetProps } from '../../types.js';
	import type { FeedItem, MediaRelease, Reminder } from '@pendi/types';
	import {
		ROW_GAP_PX,
		ROW_PX,
		TIER_BREAKPOINTS,
		rowsThatFit,
		tierAtLeast,
		type ContentBox,
		type ContentTier
	} from '../../sizes.js';
	import { roughReader, ROUGH_HINT } from '../../rough.js';
	import {
		BellRing,
		CheckSquare,
		FolderKanban,
		NotebookPen,
		PenLine,
		Rss,
		Tv
	} from '@lucide/svelte';
	import WidgetShell from '../../widget-shell.svelte';
	import { filterDayContext, releaseWindow } from './digest-data.js';
	import { digestLead, digestRows, type DigestKind, type DigestRow } from './digest-rows.js';

	let { ctx, editing, size }: WidgetProps = $props();

	const todayStr = new Date().toISOString().slice(0, 10);
	// Which day this is, in the ONE line the header has. The old tile spent a
	// second header line on it, which is the line that wrapped at 124 px.
	const tense = $derived(ctx.isToday ? 'This day' : ctx.date < todayStr ? 'That day' : 'Coming up');
	const tenseWord = $derived(
		ctx.isToday ? 'today' : ctx.date < todayStr ? 'that day' : 'the day ahead'
	);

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
	const busy = $derived(loading && loadedFor !== ctx.date);

	// Project sessions are owed time with a block of their own, so they rank with
	// the day's obligations rather than with its offerings (ctx.plan is
	// date-guarded upstream).
	const projectBlocks = $derived(
		(ctx.plan?.blocks ?? []).filter((b) => b.uid.startsWith('project-'))
	);
	// A project can be a passion project: its register is the person's own
	// declaration, so a leisure-tagged session gets a window here too rather than a
	// clock range (docs/WELLBEING_EVIDENCE.md §4.2 — the register selects the
	// vocabulary, never the activity). Read over the whole day so the phrase is
	// clamped exactly as the timeline clamps it.
	const say = $derived(roughReader(ctx.plan?.blocks ?? []));

	const rows = $derived(digestRows({ data, projects: projectBlocks, hour12: ctx.hour12, say }));
	const lead = $derived(digestLead(rows));

	/** The icon that replaces the section header a row used to sit under. */
	const KIND_ICON = {
		reminder: BellRing,
		todo: CheckSquare,
		project: FolderKanban,
		release: Tv,
		read: Rss
	};
	/** …and the name a screen reader hears for it, since there is no visible
	 *  label. It rides on the icon (`role="img"`), not on a `sr-only` span: a
	 *  visually-hidden span is a 1 px `overflow: hidden` box with a whole phrase
	 *  inside it, which is a real overflow however invisible. */
	const KIND_LABEL: Record<DigestKind, string> = {
		reminder: 'Reminder',
		todo: 'Deadline',
		project: 'Project session',
		release: 'Episode',
		read: 'In your reader'
	};

	/**
	 * The journal doorway's height ceiling, per tier: its 1 px border + 6 px of
	 * top padding + the taller of the pen icon and its line box(es). The stream
	 * reserves exactly this and the block is capped at it, so a wider font face
	 * (Atkinson, OpenDyslexic) can never grow the doorway into the rows.
	 *
	 * `strip` and below get none: a 2×1 has 84 px of body at the narrowest board,
	 * and spending a quarter of it on a line that repeats what the whole tile
	 * already does costs a row of real facts.
	 */
	const JOURNAL_PX: Record<ContentTier, number> = {
		nano: 0,
		micro: 0,
		strip: 0,
		rail: 24,
		card: 28,
		rich: 48
	};

	/**
	 * How many lines of the title a row may spend its slack on.
	 *
	 * Slack is spent on INFORMATION before it is spent on air: a 300 × 932 column
	 * gives eight rows ~106 px each, and a row that wide-open should render its
	 * fact whole rather than centre one ellipsised line in it. Two is the
	 * ceiling — past that a tile row stops being a row and the tile starts being
	 * the journal page it links to (DESIGN.md rule 4: detail is one tap away).
	 */
	const MAX_ROW_LINES = 2;

	/** One rendered line of the stream: an item, or the "there are more" marker
	 *  that always ends it when the day out-runs the box. */
	type StreamCell = { row: DigestRow; more?: never } | { row?: never; more: number };

	/**
	 * Rule 2 as this widget's layout: how many rows fit WHOLE after the doorway,
	 * how tall each one really is, and how they are dealt into columns.
	 *
	 * EVERY NUMBER HERE COMES OFF THE BOX, not off the tier. The tier only picks
	 * the type step (`ROW_PX`) and the doorway's height; the row count, the row's
	 * height and the number of lines it renders are all shares of the pixels this
	 * particular box has. A tier-keyed row CEILING is what left a 300 × 932
	 * column with eight 44 px rows in its top third and half the tile blank above
	 * the journal line — the reach probe cannot see a hole in the MIDDLE, but a
	 * person can, and rule 6 is about the person.
	 *
	 * Two columns only when the box really is two grid cells wide AND there are
	 * enough rows to fill both — a second column that runs out a third of the way
	 * down is the dead 40% rule 6 is about. The width test is the ladder's own
	 * one-cell/two-cell line ({@link TIER_BREAKPOINTS.cell}), not a fresh number.
	 */
	function streamFor(box: ContentBox) {
		const tier = box.tier;
		const footPx = JOURNAL_PX[tier];
		/** One line of the row's own type step. */
		const lineH = ROW_PX[tier];
		// A single-cell-wide box hands the title 80–130 px, which is 11–17
		// characters: an ellipsis where the fact should be, on the very font axis
		// (Atkinson, OpenDyslexic) that people who need it read on. Rule 2 says
		// fewer facts rendered WHOLE beats more rendered clipped, so a narrow box
		// budgets two lines per row from the start and shows fewer rows.
		// Width is a question for the BOX — the ladder answers it wrong, since
		// `rail` outranks `strip` and is the narrowest box on the board.
		const budgetLines = box.wide ? 1 : MAX_ROW_LINES;
		const rowPx = lineH * budgetLines;
		// The height the LIST really gets. Computed ONCE, because the row count
		// and the row height have to be shares of the same pixels: `rowsIn` would
		// re-do this subtraction for the count and leave the height guessing.
		const listH = box.h - (footPx ? footPx + ROW_GAP_PX : 0);
		const per = rowsThatFit(listH, rowPx);
		const cols = box.w >= 2 * TIER_BREAKPOINTS.cell && rows.length > per ? 2 : 1;
		const capacity = Math.max(0, per) * cols;
		// The marker costs a row, so it only earns its place when at least one
		// real row survives beside it.
		const more = rows.length > capacity && capacity >= 2 ? rows.length - (capacity - 1) : 0;
		const shown = rows.slice(0, more ? capacity - 1 : Math.min(rows.length, capacity));
		const cells: StreamCell[] = shown.map((row) => ({ row }));
		if (more > 0) cells.push({ more });
		const perCol = Math.max(1, Math.ceil(cells.length / cols));
		const columns: StreamCell[][] = [];
		for (let c = 0; c < cols; c++) {
			const slice = cells.slice(c * perCol, (c + 1) * perCol);
			if (slice.length) columns.push(slice);
		}
		// What one rendered row really gets: the list's height shared by the rows
		// ACTUALLY in it (the longest column, so both columns keep one baseline).
		// The rows are `flex-1`, so the browser does this division for real — this
		// is the same division done in advance, and only to answer "does a second
		// line of the title fit in that share?".
		const slot = Math.max(rowPx, Math.floor((listH - (perCol - 1) * ROW_GAP_PX) / perCol));
		// A day with nothing on it has no rows to protect, so the doorway earns its
		// place at `strip` too: with the list empty, the tile IS the invitation
		// rather than a label with a blank under it (DESIGN.md's empty-state rule).
		// Not while LOADING, though — an empty `rows` there means "not back yet",
		// and a doorway that appears for a second and then leaves is a layout jump.
		const bare = !busy && columns.length === 0;
		return {
			columns,
			perCol,
			rowPx,
			/**
			 * Lines of title per row. A narrow box already paid for its second line
			 * in `rowPx`, so it always gets it; a wide one takes it only where the
			 * slack pays — which is exactly where the old ceiling left a hole.
			 */
			lines: Math.max(budgetLines, Math.min(MAX_ROW_LINES, Math.floor(slot / lineH))),
			foot: footPx > 0 || bare,
			footPx: footPx > 0 ? footPx : JOURNAL_PX.card,
			/** Nothing lands on this day (or the box holds no row at all). */
			bare,
			/** Skeleton length while the day's sources land. */
			skeleton: Math.max(1, Math.min(per, 6))
		};
	}

	/** The day's items carry their when/where beside the title only where there
	 *  is a second grid cell of width to put it in. */
	const metaOf = (row: DigestRow, box: ContentBox): string | undefined =>
		!box.wide ? undefined : tierAtLeast(box.tier, 'card') ? row.meta : row.metaShort;
</script>

<WidgetShell
	title={tense}
	icon={NotebookPen}
	chevron
	{size}
	{editing}
	label="Open this day’s journal"
	onActivate={ctx.openJournal ? () => ctx.openJournal?.(ctx.date) : undefined}
	bodyClass="flex min-h-0 flex-col"
>
	{#snippet children(box)}
		{#if box.tier === 'nano' || box.tier === 'micro'}
			<!-- ONE headline fact: how many of the top-ranked kind land today. A
			     mixed total ("8") is a number about nothing; this one always has its
			     noun under it, and the rest is one tap away. The hero's own <p>
			     takes the height and centres INSIDE it, so the tile fills its box
			     instead of pinning a lump to the middle (rule 6).
			     The pen is the only thing carrying this tile's identity and its
			     affordance at `micro`, where the shell suppresses the header (and
			     with it the icon and the chevron) — the tile opens the day's
			     journal, and rule 8 says something has to say so visibly. -->
			{#if box.tier !== 'nano'}
				<NotebookPen class="mx-auto size-3.5 shrink-0 text-primary" aria-hidden="true" />
			{/if}
			{#if busy}
				<div class="min-h-0 flex-1 animate-pulse rounded bg-muted/60"></div>
			{:else if lead}
				<p
					class="flex min-h-0 flex-1 items-center justify-center font-display text-3xl leading-none font-semibold tabular-nums"
				>
					{lead.count}
				</p>
				{#if box.tier !== 'nano'}
					<p class="shrink-0 truncate text-center text-[11px] text-muted-foreground">
						{lead.noun}
					</p>
				{/if}
			{:else}
				<p
					class="flex min-h-0 flex-1 items-center justify-center text-center text-sm leading-tight font-medium"
				>
					A quiet day
				</p>
			{/if}
		{:else}
			{@const v = streamFor(box)}
			{@const dense = tierAtLeast(box.tier, 'card')}
			<!-- The stream. Every row is `v.lines` lines tall at most, which is what
			     the budget above counted, so it can size them without knowing what
			     they say. `flex-1` and NO max-height: the rows share whatever the box
			     really leaves, so the last one lands on the journal rule instead of
			     hundreds of pixels above it. -->
			{#if busy}
				<ul class="flex min-h-0 flex-1 flex-col gap-1">
					{#each Array.from({ length: v.skeleton }, (_, i) => i) as i (i)}
						<li class="flex min-w-0 flex-1 items-center" style="min-height:{v.rowPx}px">
							<span class="h-3 animate-pulse rounded bg-muted/60" style="width:{i % 2 ? 60 : 85}%"
							></span>
						</li>
					{/each}
				</ul>
			{:else if v.bare}
				<!-- One short line, centred so it reads as a state and not as an
				     orphaned first row, with the journal line under it as the single
				     invitation. No pitch, no explanation of what the tile is for. -->
				<p
					class="flex min-h-0 flex-1 items-center justify-center text-center {dense
						? 'text-sm'
						: 'text-xs'} text-muted-foreground"
				>
					A quiet day
				</p>
			{:else}
				<div class="flex min-h-0 flex-1 gap-4">
					{#each v.columns as col, ci (ci)}
						<ul class="flex min-h-0 min-w-0 flex-1 flex-col gap-1">
							{#each col as cell (cell.row?.key ?? 'more')}
								<li class="flex min-w-0 flex-1 items-center gap-1.5" style="min-height:{v.rowPx}px">
									{#if cell.row}
										{@const Icon = KIND_ICON[cell.row.kind]}
										{@const meta = metaOf(cell.row, box)}
										<Icon
											class="{dense ? 'size-3.5' : 'size-3'} shrink-0 text-muted-foreground"
											role="img"
											aria-label={cell.row.rough
												? `${KIND_LABEL[cell.row.kind]}, ${ROUGH_HINT}`
												: KIND_LABEL[cell.row.kind]}
										/>
										<!-- `line-clamp-2` is rule 5's multi-line form, and it is the
										     shape a narrow box takes: the title is the fact, and half of
										     it under an ellipsis is not the fact. -->
										<span
											class="min-w-0 flex-1 {dense ? 'text-sm' : 'text-xs'} {v.lines > 1
												? 'line-clamp-2'
												: 'truncate'}">{cell.row.text}</span
										>
										{#if meta}
											<span
												class="max-w-[45%] shrink-0 truncate {dense
													? 'text-xs'
													: 'text-[11px]'} tabular-nums text-muted-foreground">{meta}</span
											>
										{/if}
									{:else}
										<span
											class="min-w-0 flex-1 truncate {dense
												? 'text-xs'
												: 'text-[11px]'} text-muted-foreground">+{cell.more} more</span
										>
									{/if}
								</li>
							{/each}
							<!-- A short second column keeps its rows on the FIRST column's
							     baseline: without these the browser shares the same height
							     between fewer rows and the two columns drift apart. Empty, so
							     they paint nothing and buy no reach in the probe. -->
							{#each Array.from({ length: v.perCol - col.length }, (_, i) => i) as i (`pad-${i}`)}
								<li class="flex-1" aria-hidden="true"></li>
							{/each}
						</ul>
					{/each}
				</div>
			{/if}

			<!-- The journal doorway. Not a control of its own: the whole tile is the
			     button (see the note at the top), so this is what visibly affords it. -->
			{#if v.foot}
				<div
					class="mt-1 flex shrink-0 items-start gap-2 overflow-hidden border-t pt-1.5"
					style="max-height:{v.footPx}px"
				>
					<PenLine class="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden="true" />
					{#if journal?.preview}
						<span
							class="min-w-0 flex-1 {dense ? 'text-sm' : 'text-xs'} {box.tier === 'rich'
								? 'line-clamp-2'
								: 'truncate'}">{journal.preview}</span
						>
					{:else}
						<!-- A single-cell-wide rail has ~76 px of text: the invitation
						     truncates to nothing there, so it keeps the noun instead. -->
						<span
							class="min-w-0 flex-1 truncate {dense ? 'text-sm' : 'text-xs'} text-muted-foreground"
							>{box.wide ? `Write about ${tenseWord}` : 'Journal'}</span
						>
					{/if}
				</div>
			{/if}
		{/if}
	{/snippet}
</WidgetShell>
