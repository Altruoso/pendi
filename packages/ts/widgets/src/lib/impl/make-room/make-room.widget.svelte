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
	//   strip  — the two or three that fit as full-width rows.
	//   rail   — the same rows, narrow: label + the affordance, no dismiss.
	//   card   — rows with a labelled action and a dismiss control.
	//   rich   — the same, with the row's remaining datum (when it is due).
	//
	// Every row is a tap target ≥ TAP_MIN_PX whose trailing icon NAMES what the tap
	// does, so the primary action survives at 124 px (rule 8) and one gesture never
	// means two things. The row COUNT comes from `rowsIn`, and the rows FLEX to fill
	// whatever the box has left, so a 300 × 932 column is a list and not a lump at
	// the top of one (rule 3).
	//
	// A row also changes SHAPE with the height it is given, which is the other half
	// of rule 3: past `ROW_STACK_PX` it stops being a line with a trailing action
	// and becomes a card — label pinned top, action pinned bottom — because a
	// centred blob inside a 144 px rectangle fills the box on paper and looks like
	// dead air on screen. It stays ONE button either way.
	//
	// WHAT THE TILE SHOWS OF A ROW. The engine's `reason` is a sentence: the thing
	// plus a gloss on it ("Your own time is thin today — carve a little back?").
	// The tile shows the THING — a reach row's `prefill.title`, a keep row's own
	// block title — and cuts the gloss (rule 3). The one fact a title leaves out is
	// WHEN it is due, so that tail alone comes back as a second line where a row is
	// tall enough to hold one. Make-room declares no `detail` component, so nothing
	// dropped here has a page to hide on: every drop below is a drop to a LARGER
	// SIZE, and the report says so.
	import type { WidgetProps } from '../../types.js';
	import type { Reminder, Rhythm } from '@pendi/types';
	import { composeFulfillment, type FulfillmentRow } from '@pendi/engine';
	import WidgetShell from '../../widget-shell.svelte';
	import {
		ROW_GAP_PX,
		TAP_MIN_PX,
		rowsIn,
		tierAtLeast,
		tierAtMost,
		type ContentBox
	} from '../../sizes.js';
	import { CalendarPlus, Check, RotateCw, Sparkles, X } from '@lucide/svelte';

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
	 * When a row stops being a LINE and becomes a CARD.
	 *
	 * The 2-column board hands out boxes up to 932 px tall (a `column`/`tower`/
	 * `canvas` at the 744 end of the mobile band). Six ideas sharing that is ~144 px
	 * a row, and a centred label + trailing action inside 144 px is a small blob
	 * floating in the middle of a big empty rectangle — technically "filling the
	 * box" (rule 3) while looking like padding pretending to be content. Past this
	 * height the row pins its label to the top and its action to the bottom, so the
	 * height becomes structure and a bigger target instead of dead air.
	 *
	 * The floor is what the stacked layout actually costs: two `text-sm` label
	 * lines (40) + the `text-xs` due line (16) + the action pill (34) + the row's
	 * own padding (16) + the gaps between them (~8) = 114. At 120 the tallest row
	 * that stays a line is the 616 × 616 block's ~91 px — which reads well as one —
	 * and the shortest that becomes a card is ~144, which does not.
	 */
	const ROW_STACK_PX = 120;

	/**
	 * The tallest a row may grow. Rows FLEX to fill (rule 3), but a day with one
	 * idea on a 932 px canvas would otherwise paint a single 880 px slab. Beyond
	 * this the surplus is genuinely surplus — the box is larger than the day's data,
	 * and a calm list that ends beats two enormous ones. Set well above the ~144 px
	 * the real boards produce, so it only catches the degenerate case.
	 */
	const ROW_MAX_PX = 176;

	/** How many reach rows we ASK the engine for. The LAYOUT decides how many get
	 *  painted (`rowsIn`), so this only has to out-run the tallest box the board
	 *  hands out; the engine still returns only as many as there are real unmet
	 *  needs, so a generous cap never invents filler. */
	const REACH_CAP = 12;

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

	/**
	 * The one fact {@link labelOf} drops: WHEN it is due.
	 *
	 * The engine composes a deadline row's reason as `<title><due phrase>`
	 * (`dueReason`), so when the reason starts with the title the remainder is the
	 * deadline and nothing else. Anything not of that shape is a gloss on the title
	 * ("carve a little back?", "keep it on today?") and the tile cuts it — so this
	 * returning `''` is the normal, correct outcome for most rows.
	 */
	function metaOf(r: FulfillmentRow): string {
		const title = r.prefill?.title;
		if (!title || !r.reason.startsWith(title)) return '';
		return r.reason
			.slice(title.length)
			.replace(/^[\s,]+/, '')
			.replace(/[.?!]+$/, '')
			.replace(/^is\s+/, '');
	}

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
	 *  aside until tomorrow. Dropped below two grid cells of width (rule 7) — it is
	 *  reachable at every wider size. */
	function dismiss(r: FulfillmentRow) {
		if (r.kind === 'keep' && r.blockUid) ctx.dismissBlock?.(r.blockUid);
		snooze(r.id);
	}
</script>

<!-- Declared out here, not inside the shell: the shell has to know whether an
     action REALLY renders, and `action={cond ? snippet : undefined}` is how a
     non-size condition (no refresh capability) is expressed. The SIZE gate is
     `actionFrom`, which the shell applies itself. -->
{#snippet refreshAction()}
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
{/snippet}

<!-- ONE suggestion, rendered whole, with a real control under it. Used at `micro`
     and wherever the box is too short for even one full row (a strip caught by
     the edit-mode drag pill) — the two cases where "show fewer, whole" is the
     only honest answer. -->
{#snippet hero(box: ContentBox)}
	{@const top = rows[0]}
	{@const named = box.tier !== 'nano'}
	{@const lines =
		CLAMP[
			Math.min(
				4,
				Math.max(
					1,
					// The label gets whatever the caption and the button leave. `gap: 0`
					// because clamped lines are one flow with nothing between them, and
					// `rowPx: 17` because `text-xs leading-snug` is a 16.5 px line box —
					// budgeting the round 16 buys a line the box cannot pay for once an
					// accessibility font widens the text.
					rowsIn(box, {
						reserve: (named ? 15 + 4 : 0) + TAP_MIN_PX + 4,
						rowPx: 17,
						gap: 0
					})
				)
			)
		]}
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
		<!-- NOT `flex-1`. A `line-clamp-N` box clips at N lines, but only if the box
		     IS N lines: stretched by `flex-1` to the leftover height it clips at the
		     BOX instead, and an N+1th line paints under the ellipsis — "Send the
		     studio… invoice" on a 124 px tile in OpenDyslexic. Auto height makes the
		     clamp and the box the same thing, and `mt-auto` on the button keeps it
		     pinned to the bottom exactly as before. -->
		<p class="min-h-0 text-xs leading-snug font-medium text-foreground {lines}">
			{labelOf(top)}
		</p>
		<button
			type="button"
			class="mt-auto flex min-h-9 w-full shrink-0 items-center justify-center gap-1 rounded-lg border border-primary/40 px-1 text-[11px] font-medium text-primary transition-colors hover:bg-primary/10 disabled:opacity-60"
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

<WidgetShell
	title="Make room"
	icon={Sparkles}
	{size}
	{editing}
	actionFrom="card"
	action={ctx.refreshPlan ? refreshAction : undefined}
>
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
				<!-- Tall enough to stop centring a blob and start being a card. -->
				{@const stacked = rowH >= ROW_STACK_PX}
				<ul class="flex h-full min-h-0 w-full flex-col gap-1">
					{#each shown as r (r.id)}
						{@const meta = rowH >= META_MIN_PX ? metaOf(r) : ''}
						<li
							class="flex min-w-0 flex-1 items-stretch gap-1 overflow-hidden rounded-lg border {r.kind ===
							'keep'
								? 'border-border'
								: 'border-dashed'}"
							style="min-height:{rowMin}px;max-height:{ROW_MAX_PX}px"
						>
							<!-- The ROW is the control: full width, at least `rowMin` tall, and
							     the trailing icon says what pressing it does. A bare clickable
							     line is not a control (rule 8). Still ONE button when it
							     stacks — the pill inside is the row's call to action, not a
							     nested control, so the gesture stays single-meaning. -->
							<button
								type="button"
								class="flex min-w-0 flex-1 gap-1.5 px-2 text-left transition-colors hover:bg-muted/40 disabled:opacity-60 disabled:hover:bg-transparent {stacked
									? 'flex-col items-start justify-between py-2'
									: 'items-center'}"
								disabled={editing}
								onclick={() => act(r)}
							>
								<span class="min-w-0 flex-1 {stacked ? 'w-full' : ''}">
									<span
										class="line-clamp-2 {roomy ? 'text-sm' : 'text-xs'} font-medium {r.kind ===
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
										: 'text-[11px]'} font-medium text-primary {stacked
										? 'rounded-lg border border-primary/40 px-2.5 py-1.5'
										: ''}"
								>
									{#if r.kind === 'keep'}
										<Check class="size-3.5 shrink-0" />
									{:else}
										<CalendarPlus class="size-3.5 shrink-0" />
									{/if}
									{#if box.wide}<span>{r.kind === 'keep' ? 'Keep' : 'Plan it'}</span>{/if}
								</span>
							</button>
							{#if box.wide}
								<!-- Stretched to the row's full height while a row is a LINE; a
								     36 px corner target once it is a card, so the dismiss reads
								     as the card's own control and not as a tall bare strip. -->
								<button
									type="button"
									class="flex w-9 shrink-0 items-center justify-center text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground disabled:opacity-60 {stacked
										? 'h-9 self-start rounded-md'
										: ''}"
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
