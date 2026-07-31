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
	//   nano/micro — one headline fact: the top-ranked kind's count and its noun,
	//                as ONE centred group whose type step comes off the box, over
	//                a pen doorway. (Three marks pinned to the top, middle and
	//                bottom of the tile scored 100% on a bounding-box reach probe
	//                and read as an empty card to a person.)
	//   strip      — the stream, compact metas, no journal line (no height for it).
	//   rail       — the stream with no meta column (124 px has no room beside a
	//                title) but TWO lines per row, because one line of a 100 px
	//                column is 11–17 characters — an ellipsis where the fact
	//                should be — plus a one-word journal doorway.
	//   card/rich  — the stream with its when-column + the journal line; two
	//                columns once the box is two grid cells wide AND there are
	//                enough rows to fill both.
	//
	// And the rows SHARE THE BOX — but SLACK BUYS INFORMATION, THEN LEGIBILITY,
	// THEN AIR, in that order, and only the first two are unbounded. Row count,
	// row height, lines-per-row and the type step are all shares of the pixels
	// this box has, never numbers keyed to the tier: the same `card` is a 264 px
	// phone square and a 300 × 932 iPad-mini column. Letting the rows take an
	// equal share of ALL of it is the opposite mistake to a tier-keyed ceiling —
	// nine facts in a 616 × 932 tower each got a 99 px slot to carry 20 px of
	// text. So a taller box first spends its slack on a second line of real
	// context and a bigger type step, and what is left over is CAPPED and settles
	// as one block under the last row.
	//
	// WHAT THE TILE IS. One destination: the day's journal page, which renders
	// the SAME day context in full (via <DayContext>, `cap={6}`, the whole feed,
	// every item openable). So everything this tile drops is one tap away
	// (DESIGN.md rule 4) and the stream itself renders no controls — a row that
	// opens an article on one tile and the journal on another is the coin flip
	// rule 8 forbids.
	//
	// Two ways in, on purpose, and they are not the same mechanism. The whole
	// frame is the POINTER target (`onActivate`), and the header carries a real
	// `<button>` — the pen — so the shell moves `role="button"` OFF the frame
	// (`shellOpener` → 'header'). That matters for more than tidiness: `button` is
	// children-presentational in ARIA, so a frame wearing the role publishes its
	// `aria-label` and NOTHING else — a screen-reader user on a card heard "Open
	// this day's journal, button" and none of the day's nine facts. With the pen
	// there the `<ul>` stays exposed at every tier that renders a header. Below
	// that (`micro`/`nano`) there is no header to put a control in, so the frame
	// keeps the role and the label carries the one fact the tile shows.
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

	/**
	 * The opener's accessible name.
	 *
	 * It carries the headline fact because at `micro`/`nano` there is no header
	 * to hang a control on, so the FRAME wears `role="button"` — and `button` is
	 * children-presentational, which means the "3" and its noun are painted and
	 * not published. The name is the only channel left, so it says the number.
	 * At the tiers with a header the pen takes the role and the list is exposed
	 * on its own; the count is then a summary rather than the only copy.
	 */
	const openLabel = $derived(
		lead ? `${lead.count} ${lead.noun} · Open this day’s journal` : 'Open this day’s journal'
	);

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
	 * The journal line's height ceiling, per tier: its 1 px border + 6 px of top
	 * padding + the taller of the pen icon and its line box(es). The stream
	 * reserves exactly this and the block is capped at it, so a wider font face
	 * (Atkinson, OpenDyslexic) can never grow the line into the rows.
	 *
	 * `strip` and below get none: a 2×1 has 84 px of body at the narrowest board,
	 * and spending a quarter of it on the journal costs a row of real facts.
	 * Neither does any tier with nothing written yet — see {@link streamFor}.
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

	/**
	 * `text-base`'s line box — the type step a `rich` box earns once every row
	 * already fits. `ROW_PX` tops out at `text-sm` because that is the right
	 * default for a 264 px square; a 616 px-wide tower is a different room, and
	 * leaving it at the phone's step is how eight facts end up looking lost in it.
	 * Legibility is bought AFTER information ({@link DigestRow.sub}) and only
	 * when it costs no row (see the ladder in {@link streamFor}).
	 */
	const RICH_ROW_PX = 24;

	/**
	 * The ceiling on one row's slot, as a multiple of the text it carries.
	 *
	 * This is the number that stops the fix for one hole becoming eight. Rows are
	 * `flex-1`, so without a cap they divide the WHOLE list height between them —
	 * nine facts in a 616 × 932 tower got 99 px each to carry 20 px of text, which
	 * is five-times leading between consecutive rows and reads as a broken
	 * layout, not as a generous one. 1.6 keeps a row's ink at ~60% of its slot at
	 * every size; the remainder settles as ONE block under the last row, where a
	 * person reads it as "that is the whole day" rather than as drift.
	 */
	const SLOT_MAX = 1.6;

	/**
	 * The headline number's type step at `micro`, biggest first, each with the
	 * noun that sits under it.
	 *
	 * The count IS the tile at this tier, so it scales with the measured box: one
	 * fixed `text-3xl` is a lump in a 163 px body and a crowd in a 80 px one. `px`
	 * is the step's own font size, because the fit test needs a number and a class
	 * name cannot be measured.
	 */
	const HERO_STEPS = [
		{ px: 60, count: 'text-6xl', noun: 'text-sm' },
		{ px: 48, count: 'text-5xl', noun: 'text-sm' },
		{ px: 36, count: 'text-4xl', noun: 'text-xs' },
		{ px: 30, count: 'text-3xl', noun: 'text-[11px]' },
		{ px: 24, count: 'text-2xl', noun: 'text-[11px]' }
	] as const;

	/** The share of the body's height the headline number itself may take. The
	 *  rest pays for the noun that names it and the pen doorway under it, both of
	 *  which are part of the same centred unit and must not be crowded out.
	 *  0.45 is also what keeps the tile's REACH honest: the number and its noun
	 *  are two short marks, so if the number does not grow with the box the pair
	 *  huddles in the middle of it and the tile is underfilled for real rather
	 *  than by a bounding box's courtesy. */
	const HERO_SHARE = 0.45;

	/**
	 * The type step for a `micro` tile's headline, off the MEASURED box.
	 *
	 * Bounded on both axes: the height so the noun and the doorway still fit
	 * whole, the width so a two- or three-digit count cannot run out of the tile
	 * on the wide font faces (Atkinson, OpenDyslexic). 0.62 em is a conservative
	 * digit advance for the display face — it over-reserves rather than clipping.
	 */
	function heroFor(box: ContentBox, count: number | undefined) {
		const digits = String(count ?? 0).length;
		const room = Math.min(box.h * HERO_SHARE, box.w / (0.62 * digits));
		return HERO_STEPS.find((s) => s.px <= room) ?? HERO_STEPS[HERO_STEPS.length - 1];
	}

	/** One rendered line of the stream: an item, or the "there are more" marker
	 *  that always ends it when the day out-runs the box. */
	type StreamCell = { row: DigestRow; more?: never } | { row?: never; more: number };

	/**
	 * Rule 2 as this widget's layout: how many rows fit WHOLE beside the journal
	 * line, what each one renders, how tall it really is, and how they are dealt
	 * into columns.
	 *
	 * EVERY NUMBER HERE COMES OFF THE BOX, not off the tier. The tier picks the
	 * starting type step (`ROW_PX`) and the journal line's height; the row count,
	 * the row's height, the lines it renders and whether it earns the bigger step
	 * are all shares of the pixels this particular box has. A tier-keyed row
	 * CEILING is what left a 300 × 932 column with eight 44 px rows in its top
	 * third and half the tile blank above the journal line — but removing the
	 * ceiling outright is the mirror error, and traded that one hole for eight
	 * evenly-spread ones. The answer is a ladder of what to BUY with the slack,
	 * with air last and capped ({@link SLOT_MAX}).
	 *
	 * The reach probe can see neither failure: a hole in the MIDDLE keeps a
	 * bounding box honest, and so does an evenly-spread one. A person sees both,
	 * and rule 6 is about the person.
	 */
	function streamFor(box: ContentBox) {
		const tier = box.tier;
		const dense = tierAtLeast(tier, 'card');
		// The journal line carries the day's OWN words. With none written yet and
		// facts waiting for the pixels, the facts win: the header's pen is already
		// the invitation to write, so an invitation repeated as a row costs a real
		// fact and says nothing new (DESIGN.md rule 3 — keep the datum, cut the
		// gloss). It comes back the moment there is an entry to show.
		const footPx = journal?.preview ? JOURNAL_PX[tier] : 0;
		// A single-cell-wide box hands the title 80–130 px, which is 11–17
		// characters: an ellipsis where the fact should be, on the very font axis
		// (Atkinson, OpenDyslexic) that people who need it read on. Rule 2 says
		// fewer facts rendered WHOLE beats more rendered clipped, so a narrow box
		// budgets two lines per row from the start and shows fewer rows.
		// Width is a question for the BOX — the ladder answers it wrong, since
		// `rail` outranks `strip` and is the narrowest box on the board.
		const titleLines = box.wide ? 1 : MAX_ROW_LINES;
		// The height the LIST really gets. Computed ONCE, because the row count
		// and the row height have to be shares of the same pixels: `rowsIn` would
		// re-do this subtraction for the count and leave the height guessing.
		const listH = box.h - (footPx ? footPx + ROW_GAP_PX : 0);
		// Two columns only when the box really is two grid cells wide AND there are
		// enough rows to fill both — a second column that runs out a third of the
		// way down is the dead 40% rule 6 is about. The width test is the ladder's
		// own one-cell/two-cell line ({@link TIER_BREAKPOINTS.cell}).
		const twoCol = box.w >= 2 * TIER_BREAKPOINTS.cell;

		/** What one candidate row height buys: rows per column, columns, total. */
		const rung = (lineH: number, sub: boolean) => {
			const rowPx = (titleLines + (sub ? 1 : 0)) * lineH;
			const per = rowsThatFit(listH, rowPx);
			const cols = twoCol && rows.length > per ? 2 : 1;
			return { lineH, sub, rowPx, per, cols, capacity: Math.max(0, per) * cols };
		};
		// THE LADDER, richest first — and every rung above the last is only ever
		// taken when EVERY row still fits on it. Buying a second line or a bigger
		// type step at the price of a fact would invert rule 2, so the search is
		// "what is the most this box can say without saying less".
		//   sub  — a reader item's publication, a whole extra fact per row.
		//   big  — `text-base` instead of `text-sm`, legibility on a 616 px box.
		// A second line only exists where the title is already down to one
		// ({@link titleLines}); a narrow box spends both of its lines on the fact.
		const baseH = ROW_PX[tier];
		const bigH = tierAtLeast(tier, 'rich') ? RICH_ROW_PX : baseH;
		const canSub = titleLines === 1 && rows.some((r) => r.sub);
		const lean = rung(baseH, false);
		const plan =
			[rung(bigH, canSub), rung(baseH, canSub), rung(bigH, false)].find(
				(r) => r.capacity >= rows.length
			) ?? lean;

		const { rowPx, per, cols, capacity, lineH, sub } = plan;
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
		// ACTUALLY in it (the longest column, so both columns keep one baseline),
		// CAPPED at {@link SLOT_MAX}. The rows are `flex-1` with that cap as a
		// `max-height`, so the browser does the division for real and freezes at
		// the ceiling; this is the same division done in advance, to answer "how
		// many lines fit in that share?" and to write the ceiling out.
		const share = Math.floor((listH - (perCol - 1) * ROW_GAP_PX) / perCol);
		const slot = Math.max(rowPx, Math.min(Math.round(rowPx * SLOT_MAX), share));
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
			slot,
			sub,
			/** The row's own type step, and the two that hang off it. */
			text: lineH === RICH_ROW_PX ? 'text-base' : dense ? 'text-sm' : 'text-xs',
			subText: lineH === RICH_ROW_PX ? 'text-sm' : dense ? 'text-xs' : 'text-[11px]',
			metaText: lineH === RICH_ROW_PX ? 'text-sm' : dense ? 'text-xs' : 'text-[11px]',
			/**
			 * Lines of title per row. A narrow box already paid for its second line
			 * in `rowPx`, so it always gets it; a wide one takes it only where the
			 * slack pays — but never when the slack already went to a `sub`, whose
			 * line is the one the title would be borrowing.
			 */
			lines: sub
				? titleLines
				: Math.max(titleLines, Math.min(MAX_ROW_LINES, Math.floor(slot / lineH))),
			foot: footPx > 0 || bare,
			footPx: footPx > 0 ? footPx : JOURNAL_PX.card,
			/** Nothing lands on this day (or the box holds no row at all). */
			bare,
			/** Skeleton length while the day's sources land. */
			skeleton: Math.max(1, Math.min(per, 6))
		};
	}

	/** `tabular-nums` lines up DIGITS. A window's home ("midday") and a deadline's
	 *  "due" are prose in the same column, and locking them to figure widths just
	 *  spaces them oddly — so the class rides on the content, not on the column. */
	const metaNumeric = (meta: string): boolean => /\d/.test(meta);

	/** The day's items carry their WHEN beside the title only where there is a
	 *  second grid cell of width to put it in. Nothing else goes in that column
	 *  (see {@link DigestRow.meta}); a row's other context is a `sub` line. */
	const metaOf = (row: DigestRow, box: ContentBox): string | undefined =>
		!box.wide ? undefined : tierAtLeast(box.tier, 'card') ? row.meta : row.metaShort;
</script>

<!-- The pen. It is the tile's one action wearing a real control, and the whole
     frame stays the pointer target beside it (the shell keeps its guarded
     click). Passing it is also what takes `role="button"` OFF the frame: that
     role is children-presentational, so while the frame wore it the day's facts
     were painted and not published to a screen reader. `actionFrom` is `strip` —
     everywhere the shell renders a header — because the exposure matters at the
     tiers that hold a LIST, and it costs one row at the two narrowest of them
     (the header grows by a tap target). A fact traded for the whole list
     becoming readable is the right way round, and the fact itself is one tap
     away (rule 4). Declared out here because the shell has to be HANDED it, and
     a snippet cannot be referenced from the tag it is written inside. -->
{#snippet write()}
	<button
		type="button"
		class="grid size-9 shrink-0 place-items-center rounded-md text-primary transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
		aria-label="Write about {tenseWord}"
		disabled={editing}
		onclick={() => ctx.openJournal?.(ctx.date)}
	>
		<PenLine class="size-4" />
	</button>
{/snippet}

<WidgetShell
	title={tense}
	icon={NotebookPen}
	chevron
	{size}
	{editing}
	label={openLabel}
	onActivate={ctx.openJournal ? () => ctx.openJournal?.(ctx.date) : undefined}
	action={ctx.openJournal ? write : undefined}
	actionFrom="strip"
	bodyClass="flex min-h-0 flex-col"
>
	{#snippet children(box)}
		{#if box.tier === 'nano' || box.tier === 'micro'}
			{@const hero = heroFor(box, lead?.count)}
			<!-- ONE headline fact: how many of the top-ranked kind land today. A
			     mixed total ("8") is a number about nothing; this one always has its
			     noun under it, and the rest is one tap away.
			     The number and the noun are ONE centred group that owns the height,
			     not two marks pinned to opposite ends of it: a hero at the vertical
			     centre with its label on the bottom padding stops reading as a
			     datum — "due" became a stranded footer a hundred pixels under the
			     "3" it names. The type step comes off the measured box for the same
			     reason (rule 6): a fixed `text-3xl` is a lump in a 163 px body.
			     Under it, the doorway — the pen with its word, so the thing this
			     tile DOES is visible and not just a 14 px identity glyph on a
			     surface that happens to be tappable (rule 8). -->
			{#if busy}
				<div class="min-h-0 flex-1 animate-pulse rounded bg-muted/60"></div>
			{:else if lead}
				<div class="flex min-h-0 flex-1 flex-col items-center justify-center">
					<p
						class="w-full text-center font-display {hero.count} leading-none font-semibold tabular-nums"
					>
						{lead.count}
					</p>
					{#if box.tier !== 'nano'}
						<p class="w-full truncate text-center {hero.noun} text-muted-foreground">
							{lead.noun}
						</p>
					{/if}
				</div>
			{:else}
				<!-- One line and nothing to group it with, so IT takes the height and
				     centres inside it — the shape rule 6 asks for when there is a single
				     mark, and the shape a two-mark datum must NOT take. -->
				<p
					class="flex min-h-0 w-full flex-1 items-center justify-center text-center text-sm leading-tight font-medium"
				>
					A quiet day
				</p>
			{/if}
			{#if box.tier !== 'nano'}
				<div class="mt-1 flex shrink-0 items-center justify-center gap-1">
					<PenLine class="size-3.5 shrink-0 text-primary" aria-hidden="true" />
					<span class="truncate text-[11px] text-muted-foreground">Journal</span>
				</div>
			{/if}
		{:else}
			{@const v = streamFor(box)}
			{@const dense = tierAtLeast(box.tier, 'card')}
			<!-- The stream. Every row is `v.lines` lines of title (plus a `sub` line
			     where the box paid for one), which is what the budget counted, so it
			     can size them without knowing what they say. `flex-1` BETWEEN
			     `min-height` and `max-height`: the rows share what the box leaves,
			     but only up to {@link SLOT_MAX} — past that they stop growing and the
			     remainder settles under the last row, instead of every row drifting
			     apart to swallow a tower's spare 400 px. -->
			{#if busy}
				<ul class="flex min-h-0 flex-1 flex-col gap-1">
					{#each Array.from({ length: v.skeleton }, (_, i) => i) as i (i)}
						<li
							class="flex min-w-0 flex-1 items-center"
							style="min-height:{v.rowPx}px;max-height:{v.slot}px"
						>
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
								<li
									class="flex min-w-0 flex-1 items-center gap-1.5"
									style="min-height:{v.rowPx}px;max-height:{v.slot}px"
								>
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
										<span class="min-w-0 flex-1">
											<!-- `line-clamp-2` is rule 5's multi-line form, and it is the
											     shape a narrow box takes: the title is the fact, and half of
											     it under an ellipsis is not the fact.
											     The two branches carry their OWN display: `line-clamp-*` is
											     `display:-webkit-box`, so a `block` sitting beside it is a
											     coin toss on utility order — and when `block` won, the clamp
											     silently stopped clamping and a rail row ran to three lines. -->
											<span
												class={v.lines > 1 ? `line-clamp-2 ${v.text}` : `block truncate ${v.text}`}
												>{cell.row.text}</span
											>
											{#if v.sub && cell.row.sub}
												<!-- The second line the box paid for: context that used to sit
												     in the when-column at the same weight as a clock. -->
												<span class="block truncate {v.subText} text-muted-foreground"
													>{cell.row.sub}</span
												>
											{/if}
										</span>
										{#if meta}
											<!-- The when-column, and only when: a clock, a range, a window's
											     home, or a deadline's "due". `tabular-nums` follows the
											     digits rather than the column (see {@link metaNumeric}). -->
											<span
												class="max-w-[45%] shrink-0 truncate {v.metaText} {metaNumeric(meta)
													? 'tabular-nums'
													: ''} text-muted-foreground">{meta}</span
											>
										{/if}
									{:else}
										<span class="min-w-0 flex-1 truncate {v.metaText} text-muted-foreground"
											>+{cell.more} more</span
										>
									{/if}
								</li>
							{/each}
							<!-- A short second column keeps its rows on the FIRST column's
							     baseline: without these the browser shares the same height
							     between fewer rows and the two columns drift apart. Empty, so
							     they paint nothing and buy no reach in the probe — and capped
							     the same way, so neither column soaks up the residue the cap
							     deliberately left under the last row. -->
							{#each Array.from({ length: v.perCol - col.length }, (_, i) => i) as i (`pad-${i}`)}
								<li class="flex-1" style="max-height:{v.slot}px" aria-hidden="true"></li>
							{/each}
						</ul>
					{/each}
				</div>
			{/if}

			<!-- The journal line. Not a control — the header's pen is that — so it is
			     here for what it SAYS: the day in the person's own words, which is
			     the one fact on this tile nothing else can stand in for. Which is
			     also why it only renders with something written in it; the `{:else}`
			     branch below is the empty day's single invitation, not a second
			     affordance under a list. -->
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
