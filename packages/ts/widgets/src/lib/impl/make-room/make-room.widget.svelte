<script lang="ts">
	// The Make-room widget — "round out your day", the keyless fulfillment
	// recommender, lifted off the page into its own board tile. It surfaces what the
	// scheduler already placed (keep rows) and the next unmet needs (reach rows);
	// "Plan it" opens the add-event editor prefilled (the user sets the real
	// when/where), "take it off" removes a placed block. Per-row snooze is
	// date-scoped localStorage that feeds the engine's suppression set. Rhythm reach
	// rows ride the same rhythmNudge opt-out. It reads/acts ONLY through ctx (plan,
	// profile, rhythms, planActivity, dismissBlock) — never the API client.
	//
	// LAYOUT (DESIGN.md "Widgets"). The tile is a LIST OF DECISIONS, so the ladder
	// is about how many decisions fit whole and how much of each one we can show,
	// never about which facts to cram in:
	//
	//   micro  — the top suggestion, and a real button to act on it. One fact.
	//   strip  — the two or three that fit as full-width rows, labelled; no
	//            dismiss, and so no refresh either (see `undoable`).
	//   rail   — the same rows, narrow: label + the affordance, no dismiss.
	//   card   — rows with a labelled action and a dismiss control, plus the
	//            refresh that takes a dismissal back.
	//   rich   — the same, with the row's remaining datum (when it is due).
	//
	// Every row is a tap target ≥ TAP_MIN_PX whose trailing icon NAMES what the tap
	// does, so the primary action survives at 124 px (rule 8) and one gesture never
	// means two things. The row COUNT comes from `rowsIn`, and the rows FLEX to fill
	// whatever the box has left, so a 300 × 932 column is a list and not a lump at
	// the top of one (rule 3).
	//
	// A ROW STAYS A LINE AT EVERY HEIGHT. It grows (up to `ROW_MAX_PX`) and its
	// label earns more clamped lines as it does, but it never becomes a stacked
	// card: pinning the label to the top and the action to the bottom of a 145 px
	// rectangle spends the height on a hole rather than on content — six of them
	// down a 932 px column read as an unfinished screen, which is rule 3's failure
	// at row scale. A comfortable list that ends is calmer than six empty cards.
	//
	// WHAT THE TILE SHOWS OF A ROW. The engine's `reason` is a sentence: the thing
	// plus a gloss on it ("Your own time is thin today — carve a little back?").
	// The tile shows the THING — a reach row's `prefill.title`, a keep row's own
	// block title — and cuts the gloss (rule 3). The one fact a title leaves out is
	// WHEN it is due, so that datum alone comes back as a second line where a row
	// is tall enough to hold one — read off the row's SIGNAL and its source record,
	// never off the shape of its prose (see `metaOf`). Make-room declares no
	// `detail` component, so nothing dropped here has a page to hide on: every drop
	// below is a drop to a LARGER SIZE, and the report says so.
	import type { WidgetProps } from '../../types.js';
	import type { Reminder, Rhythm } from '@pendi/types';
	import { composeFulfillment, type FulfillmentRow } from '@pendi/engine';
	import WidgetShell from '../../widget-shell.svelte';
	import {
		ROW_GAP_PX,
		TAP_MIN_PX,
		rowsIn,
		rowsThatFit,
		tierAtLeast,
		tierAtMost,
		type ContentBox
	} from '../../sizes.js';
	import { CalendarPlus, Check, RotateCw, Sparkles, X } from '@lucide/svelte';
	import { metaOf as rowMeta } from './make-room.meta.js';

	let { ctx, editing, size }: WidgetProps = $props();

	// Bumped by the reload control to re-fetch reminders/rhythms; the reminder &
	// rhythm effects read it so they re-run on demand (not just on date change).
	let reloadKey = $state(0);
	let refreshing = $state(false);

	const SNOOZE_KEY = 'pendi_make_room_snooze';
	let rhythms = $state<Rhythm[]>([]);
	let reminders = $state<Reminder[]>([]);
	let snoozed = $state<Record<string, boolean>>({});

	/**
	 * A row is a tap target FIRST (rule 7/8) and a two-line label second, so its
	 * minimum height is the taller of the two. These are `rowsIn`'s `rowPx` — the
	 * option exists precisely because a row that is a 36 px tap target is not the
	 * 16 px text line `ROW_PX` assumes — not a fresh density threshold.
	 */
	/** A wide, one-grid-row box (`strip`): the tap floor, labels at `text-xs`. */
	const ROW_MIN_STRIP = TAP_MIN_PX;
	/** A narrow column (`rail`): 124 px of width needs two `text-xs` lines (32) to
	 *  say anything, so the row is a little taller than the tap floor. */
	const ROW_MIN_RAIL = 44;
	/** `card`/`rich`: two `text-sm` lines (40) plus breathing room. */
	const ROW_MIN_CARD = 46;
	/** A row only earns the due-date line once it can hold BOTH whole: two
	 *  `text-sm` label lines (40) + a `text-xs` tail (16) + the gap. */
	const META_MIN_PX = 60;

	/**
	 * The tallest a row may grow. Rows FLEX to fill (rule 3) — a comfortable line
	 * with its content centred reads as a spacious list at any height the real
	 * boards produce (the 616 × 932 tower's ~120–145 px looks like the 616 × 616
	 * block's ~91 px with more air, which is why a row is never a stacked card).
	 *
	 * The cap is for the DEGENERATE case only: a day with one idea left on a 932 px
	 * canvas would otherwise paint a single 880 px slab. 144 clears the tallest row
	 * a full list produces on any board we ship, so it never introduces a gap where
	 * the flex was already filling the box, and a genuinely short list ends in
	 * honest whitespace instead of two enormous rows.
	 */
	const ROW_MAX_PX = 144;

	/** Vertical breathing room inside a row, and the `text-xs`/`text-sm` line
	 *  boxes the label and its due line occupy — the budget `rowsThatFit` spends
	 *  when it decides how many label lines a row's height has paid for. */
	const ROW_PAD_PX = 12;
	const LABEL_LINE_XS = 17;
	const LABEL_LINE_SM = 21;

	/** How many reach rows we ASK the engine for. The LAYOUT decides how many get
	 *  painted (`rowsIn`), so this only has to out-run the tallest box the board
	 *  hands out; the engine still returns only as many as there are real unmet
	 *  needs, so a generous cap never invents filler. */
	const REACH_CAP = 12;

	/**
	 * The hero layout's two spending limits.
	 *
	 * A tile-length title is three clamped lines at the outside — past that it is
	 * not a title — so whole lines beyond that are spare, and rule 8 hands spare
	 * to the CONTROL ("if the tile cannot hold the datum and a real control, the
	 * control wins"). `HERO_CTRL_MAX` is where that stops being generous and starts
	 * being a slab: at 72 the biggest tile the board hands out (a 181 px tablet
	 * `tile`) gets a control a little under half its height, and anything past that
	 * goes back to the label's own breathing room.
	 */
	const HERO_LINES_MAX = 3;
	const HERO_CTRL_MAX = 72;

	/** `-webkit-line-clamp` steps as literals — Tailwind cannot see a computed
	 *  class name, so the clamp count is a table lookup, not a template string. */
	const CLAMP: Record<number, string> = {
		1: 'line-clamp-1',
		2: 'line-clamp-2',
		3: 'line-clamp-3',
		4: 'line-clamp-4'
	};

	// Snooze is per-day: reload whenever the viewed date changes (the board persists
	// across day navigation, so the widget never remounts to reset it).
	$effect(() => {
		const d = ctx.date;
		let next: Record<string, boolean> = {};
		try {
			const raw = localStorage.getItem(SNOOZE_KEY);
			if (raw) {
				const parsed = JSON.parse(raw) as { date: string; ids: string[] };
				if (parsed.date === d) next = Object.fromEntries(parsed.ids.map((id) => [id, true]));
			}
		} catch {
			/* a broken snooze record just means a row may show */
		}
		snoozed = next;
	});

	// Rhythm reach rows ride the same opt-out the single nudge used.
	$effect(() => {
		void reloadKey; // re-fetch when the reload control is tapped
		if (!ctx.rhythmNudge || !ctx.getRhythms) {
			rhythms = [];
			return;
		}
		let alive = true;
		void ctx
			.getRhythms()
			.then((r) => {
				if (alive) rhythms = r;
			})
			.catch(() => {
				/* no rhythms → no rhythm rows */
			});
		return () => {
			alive = false;
		};
	});

	// Pending reminders feed the deadline-prioritized reach rows alongside to-dos.
	$effect(() => {
		void reloadKey; // re-fetch when the reload control is tapped
		if (!ctx.getReminders) {
			reminders = [];
			return;
		}
		let alive = true;
		void ctx
			.getReminders()
			.then((r) => {
				if (alive) reminders = r;
			})
			.catch(() => {
				/* no reminders → no reminder rows */
			});
		return () => {
			alive = false;
		};
	});

	const rows = $derived.by((): FulfillmentRow[] => {
		if (!ctx.plan || !ctx.profile) return [];
		try {
			return composeFulfillment({
				plan: ctx.plan,
				profile: ctx.profile,
				date: ctx.date,
				rhythms: ctx.rhythmNudge ? rhythms : [],
				todos: ctx.todos.items,
				reminders,
				projects: ctx.projects?.list,
				projectSteps: ctx.projects?.steps,
				suppressed: Object.keys(snoozed),
				weather: ctx.plan.weather,
				maxReach: REACH_CAP
			});
		} catch {
			return [];
		}
	});

	/** uid → the placed block's own title, so a `keep` row can name WHAT is on the
	 *  day instead of the sentence explaining why it is (rule 3: keep the datum). */
	const blockTitles = $derived(
		new Map((ctx.plan?.blocks ?? []).map((b) => [b.uid, b.title] as const))
	);

	/** The crisp thing a row is about. A reach row already carries it (it is what
	 *  the editor gets prefilled with); a keep row's is on the block it points at.
	 *  The sentence is the last resort, never the first choice. */
	function labelOf(r: FulfillmentRow): string {
		return r.prefill?.title ?? (r.blockUid ? blockTitles.get(r.blockUid) : undefined) ?? r.reason;
	}

	/** id → the project a `project` reach row came from. The engine keys those rows
	 *  `reach-project-<id>`, and the project carries the one fact the row's prose
	 *  buries — see `make-room.meta.ts`. */
	const projectsById = $derived(new Map((ctx.projects?.list ?? []).map((p) => [p.id, p])));

	/** The row's remaining datum (when it is due), gated on the row's own SIGNAL
	 *  and read off its source record — never off the shape of its prose. The rule
	 *  and its proof live in `make-room.meta.ts` / `make-room.meta.test.ts`. */
	const metaOf = $derived((r: FulfillmentRow) =>
		rowMeta(r, {
			date: ctx.date,
			projectTarget: (id) => projectsById.get(id)?.targetDate
		})
	);

	// Reload: bring back everything dismissed today, re-fetch reminders/rhythms, and
	// recompute the plan — for when the day got cleared out or needs fresh ideas.
	async function reload() {
		if (refreshing || editing) return;
		snoozed = {};
		try {
			localStorage.setItem(SNOOZE_KEY, JSON.stringify({ date: ctx.date, ids: [] }));
		} catch {
			/* clearing an unwritable store is a no-op */
		}
		reloadKey += 1;
		refreshing = true;
		try {
			await ctx.refreshPlan?.();
		} finally {
			refreshing = false;
		}
	}

	function snooze(id: string) {
		snoozed = { ...snoozed, [id]: true };
		try {
			localStorage.setItem(
				SNOOZE_KEY,
				JSON.stringify({ date: ctx.date, ids: Object.keys(snoozed) })
			);
		} catch {
			/* session-only snooze is fine */
		}
	}

	/** The row's PRIMARY action, and the only thing a tap on the row ever does:
	 *  plan a proposal, acknowledge something already placed. The trailing icon on
	 *  every row names which, so the gesture is never ambiguous (rule 8). */
	function act(r: FulfillmentRow) {
		if (r.kind === 'reach') {
			if (r.prefill) ctx.planActivity?.(r.prefill);
			snooze(r.id);
			return;
		}
		snooze(r.id);
	}

	/** The row's secondary action: take a placed block off today, or put a proposal
	 *  aside until tomorrow. Rendered exactly where its remedy is — see
	 *  {@link undoable}. */
	function dismiss(r: FulfillmentRow) {
		if (r.kind === 'keep' && r.blockUid) ctx.dismissBlock?.(r.blockUid);
		snooze(r.id);
	}

	/**
	 * Where the tile offers to TAKE SOMETHING AWAY — and, identically, where it
	 * offers the control that brings it back. ONE predicate, because the two are
	 * one decision: `dismiss` removes a real placed block on a keep row and hides
	 * an idea for the rest of the day on a reach row, and `reload` is the only
	 * thing on this tile that un-hides one. Gated apart they drifted, and the band
	 * between the two gates was a phone 2×1 (334 × 159, `strip`): an X on every
	 * row, and nothing in the header but the count. Destruction without its
	 * remedy is what PRODUCT.md's "suggestions are soft, reversible" forbids.
	 *
	 * `card` is the line this file's own ladder already drew — "card — rows with a
	 * labelled action and a dismiss control" — so the code, not the intent, was
	 * the thing out of step. Closing the gap the other way (rendering the REFRESH
	 * from `strip`) costs a decision at every phone strip: a `TAP_MIN_PX` header
	 * button turns the shell's 18 px strip header (`SHELL_HEADER_PX.strip`) into
	 * 40, so the body goes 119 → 97 px and `rowsIn` drops 3 rows to 2 (and 2 to 1
	 * on a 320 phone's 264 × 124). Rule 7 spends that the other way round: a
	 * SECONDARY control that cannot fit is dropped and stays reachable at a larger
	 * size. The row itself is the primary action; the dismiss is the secondary
	 * one, so it moves up to `card` and the three rows stay. Nothing is lost —
	 * make-room has no `detail`, so this is a drop to a LARGER SIZE (a 2×2 is one
	 * resize away on every board we ship), and taking a block off the day is the
	 * timeline's own gesture besides.
	 *
	 * No `ctx.refreshPlan` test: `reload()` optional-chains it and clears the
	 * snooze map either way, so the button is a real undo even where the app
	 * cannot recompute a plan — and gating it on a CAPABILITY would re-open this
	 * same hole through data instead of through pixels.
	 *
	 * (`tierAtLeast(box.tier, 'card')` already implies `box.wide`, so this is
	 * strictly a SUBSET of the `box.wide` gate it replaces — it can only ever
	 * remove a dismiss, never add one where there wasn't one. `contentBox` reads
	 * both facts off the FRAME it is handed, and `contentTier` only returns
	 * `card`/`rich` once BOTH axes clear `TIER_BREAKPOINTS.cell`, which is the
	 * same 224 px `wide` tests the width against.)
	 */
	const undoable = (box: ContentBox) => tierAtLeast(box.tier, 'card');
</script>

<!-- The header's trailing slot. It carries TWO things, gated differently on
     purpose, so the gate lives here rather than in `actionFrom`: the COUNT is a
     datum and renders wherever the header does, the refresh BUTTON is a
     `TAP_MIN_PX` control that appears exactly where a row's dismiss does
     (`undoable` — the two are one decision, and its comment is where the
     reasoning lives).
     The shell's rule against an `{#if}` in here is about a slot that can emit
     NOTHING, which would have it believe a control is on screen when none is;
     the count keeps the slot occupied wherever there are ideas to count. -->
{#snippet headerMeta(box: ContentBox)}
	{#if rows.length}
		<!-- The datum the wave's copy cut took with it. "6 ways to round out your
		     day" was a sentence explaining the widget (rule 3 cuts that); "6" is
		     the fact, and it is the only cue that the list is longer than the rows
		     this box had room for — make-room has no `detail` to escalate into. -->
		<span
			class="rounded-full bg-muted px-1.5 py-0.5 text-[11px] leading-none font-medium text-muted-foreground tabular-nums"
			>{rows.length}</span
		>
	{/if}
	{#if undoable(box)}
		<button
			type="button"
			class="grid size-7 place-items-center rounded-md text-muted-foreground transition-colors pointer-coarse:size-9 hover:bg-muted hover:text-foreground disabled:opacity-60"
			title="Refresh ideas"
			aria-label="Refresh ideas"
			disabled={refreshing || editing}
			onclick={reload}
		>
			<RotateCw class="size-4 {refreshing ? 'animate-spin' : ''}" />
		</button>
	{/if}
{/snippet}

<!-- ONE suggestion, rendered whole, with a real control under it. Used at `micro`
     and wherever the box is too short for even one full row (a strip caught by
     the edit-mode drag pill) — the two cases where "show fewer, whole" is the
     only honest answer. -->
{#snippet hero(box: ContentBox)}
	{@const top = rows[0]}
	{@const named = box.tier !== 'nano'}
	<!-- The label's budget, measured at the TAP FLOOR: the caption and its gap, a
	     `TAP_MIN_PX` control, and the control's gap. `gap: 0` because clamped lines
	     are one flow with nothing between them, and `rowPx` is 17 because `text-xs
	     leading-snug` is a 16.5 px line box — budgeting the round 16 buys a line the
	     box cannot pay for once an accessibility font widens the text. -->
	{@const budget = rowsIn(box, {
		reserve: (named ? 15 + 4 : 0) + TAP_MIN_PX + 4,
		rowPx: LABEL_LINE_XS,
		gap: 0
	})}
	{@const lines = CLAMP[Math.min(HERO_LINES_MAX, Math.max(1, budget))]}
	<!-- Lines the clamp will NEVER use are spare, and they go to the control. A
	     181 px tablet tile was spending half its height on a band of nothing
	     between a two-line title and a 36 px button (rule 3's dead 40%); the same
	     pixels now make a target you cannot miss (rule 8's "the control wins").
	     The label's leftover is `budget × line − spare = min(budget, 3) × line`,
	     i.e. never less than the clamp — so growing the control can't squeeze the
	     text — and past `HERO_CTRL_MAX` the surplus goes back to the label. -->
	{@const ctrlPx = Math.min(
		HERO_CTRL_MAX,
		TAP_MIN_PX + Math.max(0, budget - HERO_LINES_MAX) * LABEL_LINE_XS
	)}
	<div class="flex h-full min-h-0 w-full flex-col gap-1">
		{#if named}
			<!-- The shell suppresses its header at `micro`, so this is the only thing
			     saying what the tile is — and it carries the count, which is the
			     glance-level fact when only one row is on screen. -->
			<div class="flex min-w-0 shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
				<Sparkles class="size-3 shrink-0 text-primary" />
				<span class="truncate">{rows.length} {rows.length === 1 ? 'idea' : 'ideas'}</span>
			</div>
		{/if}
		<!-- The WRAPPER flexes and centres; the `<p>` keeps AUTO height. A
		     `line-clamp-N` box clips at N lines, but only if the box IS N lines:
		     stretch the paragraph itself with `flex-1` and it clips at the BOX
		     instead, and an N+1th line paints under the ellipsis — "Send the
		     studio… invoice" on a 124 px tile in OpenDyslexic. Putting the flex on
		     a wrapper keeps the clamp and the paragraph the same size while the
		     leftover height is shared evenly above and below it. -->
		<div class="flex min-h-0 flex-1 items-center">
			<p class="w-full text-xs leading-snug font-medium text-foreground {lines}">
				{labelOf(top)}
			</p>
		</div>
		<button
			type="button"
			class="flex w-full shrink-0 items-center justify-center gap-1 rounded-lg border border-primary/40 px-1 text-[11px] font-medium text-primary transition-colors hover:bg-primary/10 disabled:opacity-60"
			style="min-height:{ctrlPx}px"
			disabled={editing}
			onclick={() => act(top)}
		>
			{#if top.kind === 'keep'}
				<Check class="size-3.5 shrink-0" />
			{:else}
				<CalendarPlus class="size-3.5 shrink-0" />
			{/if}
			<span class="truncate">{top.kind === 'keep' ? 'Keep' : 'Plan it'}</span>
		</button>
	</div>
{/snippet}

<WidgetShell title="Make room" icon={Sparkles} {size} {editing} action={headerMeta}>
	{#snippet children(box)}
		{#if !rows.length}
			{#if ctx.planLoading}
				<ul class="flex h-full min-h-0 w-full flex-col gap-1" aria-hidden="true">
					{#each [0, 1, 2] as i (i)}
						<li class="min-h-0 flex-1 animate-pulse rounded-lg bg-muted/60"></li>
					{/each}
				</ul>
			{:else}
				{@const roomy = tierAtLeast(box.tier, 'card')}
				<!-- Empty is a STATE, not a pitch: one short line, on a panel that owns
				     the body. Two grid layers so the panel is a real full-size surface
				     rather than a wrapper shrink-wrapped around its caption — the
				     difference between filling the box and floating in it (rule 3). -->
				<div class="grid h-full min-h-0 w-full">
					<div class="col-start-1 row-start-1 rounded-lg border border-dashed bg-muted/25"></div>
					<div
						class="col-start-1 row-start-1 flex flex-col items-center justify-center gap-1.5 p-2 text-center"
					>
						<Sparkles
							class="{tierAtLeast(box.tier, 'rich')
								? 'size-10'
								: roomy
									? 'size-8'
									: 'size-5'} shrink-0 text-primary/60"
						/>
						<p class="line-clamp-2 {roomy ? 'text-sm' : 'text-xs'} text-muted-foreground">
							{roomy ? 'Your day looks well rounded out.' : 'Well rounded out.'}
						</p>
					</div>
				</div>
			{/if}
		{:else}
			{@const roomy = tierAtLeast(box.tier, 'card')}
			{@const rowMin = roomy ? ROW_MIN_CARD : box.wide ? ROW_MIN_STRIP : ROW_MIN_RAIL}
			{@const n = Math.min(rows.length, rowsIn(box, { rowPx: rowMin, gap: ROW_GAP_PX }))}
			{#if tierAtMost(box.tier, 'micro') || n < 1}
				{@render hero(box)}
			{:else}
				{@const shown = rows.slice(0, n)}
				<!-- The height each row really gets once they share what is left. Rows
				     FLEX, so a box with more height than rows spreads it across them
				     instead of stacking minimums at the top and leaving a dead 60% —
				     capped, because past `ROW_MAX_PX` the surplus is the box being
				     bigger than the day's data, not a row wanting to be taller. -->
				{@const rowH = Math.min(ROW_MAX_PX, (box.h - (n - 1) * ROW_GAP_PX) / n)}
				{@const labelLine = roomy ? LABEL_LINE_SM : LABEL_LINE_XS}
				<ul class="flex h-full min-h-0 w-full flex-col gap-1">
					{#each shown as r (r.id)}
						{@const meta = rowH >= META_MIN_PX ? metaOf(r) : ''}
						<!-- A taller row buys the label MORE LINES, not more air: two is the
						     floor, and every whole line the height has paid for after the due
						     line and the row's own padding is one more the clamp may use. So
						     "Reply to Sam about the trip about the other thing" reads further
						     down a 616 px block than it does inside a 124 px tile, instead of
						     every row truncating at two lines whatever it was given. -->
						{@const labelLines =
							CLAMP[
								Math.min(
									4,
									Math.max(2, rowsThatFit(rowH - ROW_PAD_PX - (meta ? labelLine : 0), labelLine, 0))
								)
							]}
						<li
							class="flex min-w-0 flex-1 items-stretch gap-1 overflow-hidden rounded-lg border {r.kind ===
							'keep'
								? 'border-border'
								: 'border-dashed'}"
							style="min-height:{rowMin}px;max-height:{ROW_MAX_PX}px"
						>
							<!-- The ROW is the control: full width, at least `rowMin` tall, and
							     the trailing icon says what pressing it does. A bare clickable
							     line is not a control (rule 8).
							     The `aria-label` is UNCONDITIONAL because the visible verb is
							     not: on a 124 px rail the trailing "Plan it" drops to its icon,
							     and a lucide icon is `aria-hidden`, so without this the button's
							     whole accessible name was the item's title — a screen-reader
							     user could not tell that pressing it plans an event, nor a
							     reach row from a keep row. Verb FIRST so the wider layouts,
							     which do render it, still satisfy Label in Name (WCAG 2.5.3). -->
							<button
								type="button"
								class="flex min-w-0 flex-1 items-center gap-1.5 px-2 text-left transition-colors hover:bg-muted/40 disabled:opacity-60 disabled:hover:bg-transparent"
								aria-label="{r.kind === 'keep' ? 'Keep' : 'Plan it'}: {labelOf(r)}{meta
									? `, ${meta}`
									: ''}"
								disabled={editing}
								onclick={() => act(r)}
							>
								<span class="min-w-0 flex-1">
									<span
										class="{labelLines} {roomy ? 'text-sm' : 'text-xs'} font-medium {r.kind ===
										'keep'
											? 'text-muted-foreground'
											: 'text-foreground'}">{labelOf(r)}</span
									>
									{#if meta}
										<span
											class="mt-0.5 block truncate {roomy
												? 'text-xs'
												: 'text-[10px]'} text-muted-foreground">{meta}</span
										>
									{/if}
								</span>
								<span
									class="flex shrink-0 items-center gap-1 {roomy
										? 'text-xs'
										: 'text-[11px]'} font-medium text-primary"
								>
									{#if r.kind === 'keep'}
										<Check class="size-3.5 shrink-0" />
									{:else}
										<CalendarPlus class="size-3.5 shrink-0" />
									{/if}
									{#if box.wide}<span>{r.kind === 'keep' ? 'Keep' : 'Plan it'}</span>{/if}
								</span>
							</button>
							{#if undoable(box)}
								<!-- Stretched to the row's full height: the row is a line at every
								     height it is given, so the dismiss is the strip beside it. It
								     rides `undoable` rather than `box.wide` so it can never outlive
								     the refresh that takes it back. -->
								<button
									type="button"
									class="flex w-9 shrink-0 items-center justify-center text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground disabled:opacity-60"
									aria-label={r.kind === 'keep' ? 'Take it off today' : 'Not today'}
									disabled={editing}
									onclick={() => dismiss(r)}
								>
									<X class="size-3.5" />
								</button>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
		{/if}
	{/snippet}
</WidgetShell>
