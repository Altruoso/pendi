<script lang="ts">
	// Where a day's unresolved clashes get answered.
	//
	// The rule this whole surface exists to honour: PENDI NEVER MOVES WHAT IT
	// DOES NOT OWN. An imported calendar event is a mirror of a row that lives
	// somewhere else, so nothing offered here rewrites its time — against one you
	// get "take it off my Pendi day" and "these are the same event", and that is
	// all. When BOTH sides are imported, the sheet says so plainly instead of
	// pretending it can fix it: the change belongs in the source calendar, and
	// hiding a block in Pendi does not move the meeting. That honesty is the
	// feature; an action that only looks like a fix would be worse than none.
	//
	// Presentational, plus a busy flag. Every write (the decision, the move, the
	// hide) is the page's — it already owns the plan mutations, the toasts with
	// Undo, and the refetch.
	import { untrack } from 'svelte';
	import type { PlanBlock, PlanConflict, PlanConflictResolution } from '@pendi/types';
	import { isExternalEventUid } from '@pendi/engine';
	import {
		CalendarSync,
		ChevronDown,
		Combine,
		Copy,
		EyeOff,
		Layers,
		MoveRight
	} from '@lucide/svelte';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import Notice from '@pendi/ui/notice';
	import * as Collapsible from '@pendi/ui/collapsible';
	import { Button } from '@pendi/ui/button';
	import { formatClock, formatClockRange } from '$lib/time-format.js';

	let {
		open = $bindable(false),
		conflicts,
		blocks,
		focusId,
		onDecide,
		onMove,
		onHide,
		onOpenBlock
	}: {
		open?: boolean;
		/** The clashes still awaiting an answer — already filtered by the page to
		 *  the ones whose blocks are actually on this day. */
		conflicts: PlanConflict[];
		/** The day's blocks; the conflicts point at these by uid. */
		blocks: PlanBlock[];
		/** Open this conflict's section expanded — the timeline marker taps through
		 *  to one specific clash. Absent = expand the first. */
		focusId?: string;
		/** Record the standing answer (`accepted` / `merged` / `distinct`). */
		onDecide: (conflict: PlanConflict, resolution: PlanConflictResolution) => Promise<void> | void;
		/** Move a PENDI-OWNED block to a new start (minutes from midnight). Never
		 *  offered for an imported one. */
		onMove: (block: PlanBlock, startMin: number) => Promise<void> | void;
		/** Take a block off this day only — an `exclude`, never an edit of the source. */
		onHide: (block: PlanBlock) => Promise<void> | void;
		/** Open a block's own detail surface: the manual door, for moving it
		 *  somewhere of the user's choosing rather than the one slot offered here. */
		onOpenBlock?: (block: PlanBlock) => void;
	} = $props();

	const isoMin = (iso: string) => Number(iso.slice(11, 13)) * 60 + Number(iso.slice(14, 16));
	/** A block's end in minutes from midnight, un-folded so one running past
	 *  midnight keeps counting instead of wrapping behind its own start. */
	const endMinOf = (b: PlanBlock) => {
		const s = isoMin(b.start);
		const e = isoMin(b.end);
		return e > s ? e : e + 1440;
	};
	/** Titles ride inside buttons: long enough to recognise, short enough that the
	 *  label stays one readable line. */
	const short = (s: string, n = 26) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

	/** Join names the way a person would say them. */
	const listNames = (names: string[]): string =>
		names.length <= 1
			? (names[0] ?? '')
			: names.length === 2
				? `${names[0]} and ${names[1]}`
				: `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

	const namesOf = (b: PlanBlock): string[] =>
		b.origin?.sources.map((s) => s.name).filter((n) => !!n) ?? [];

	/** One side of a clash: the block plus where it actually lives. */
	type Side = {
		block: PlanBlock;
		/** Came in from a connected calendar — Pendi shows it, it does not own it.
		 *  `origin` is the real signal; the uid prefix is the fallback for as long
		 *  as provenance isn't stamped on every hop of the resolve chain. */
		external: boolean;
		/** "Work" / "Work and Family" — the calendars it arrived from, if known. */
		calendars: string;
		range: string;
	};

	/** Everything one card needs, derived once so the markup stays declarative. */
	type Card = {
		conflict: PlanConflict;
		sides: Side[];
		/** The blocks Pendi placed itself — the only ones it may move. */
		mine: Side[];
		imported: Side[];
		/** The overlapping stretch, folded back to a clock for display. */
		span: string;
		/** Every calendar involved, for the "this belongs over there" line. */
		sourceNames: string;
		/** How many OTHER open clashes share a block with this one. A block sitting
		 *  in three overlaps carries a single timeline mark (pointing at the
		 *  earliest), so arriving here from it must not read as "this is the only
		 *  one" — the count says out loud that there is more under this block. */
		alsoIn: number;
	};

	const cards = $derived.by<Card[]>(() => {
		const byUid = new Map(blocks.map((b) => [b.uid, b]));
		const built = conflicts.map((conflict) => {
			const sides: Side[] = conflict.blockUids
				.map((uid) => byUid.get(uid))
				.filter((b): b is PlanBlock => !!b)
				.map((b) => ({
					block: b,
					external: !!b.origin || isExternalEventUid(b.uid),
					calendars: listNames(namesOf(b)),
					range: formatClockRange(isoMin(b.start), endMinOf(b))
				}));
			return {
				conflict,
				sides,
				mine: sides.filter((s) => !s.external),
				imported: sides.filter((s) => s.external),
				// The span is stored in WAKE-UNFOLDED minutes (a night owl's 00:30 is
				// 1470), so fold it back for the clock; an end of exactly 1440 is
				// midnight, which folds to 0 and reads correctly.
				span: formatClockRange(conflict.overlapStartMin % 1440, conflict.overlapEndMin % 1440),
				sourceNames: listNames([...new Set(sides.flatMap((s) => namesOf(s.block)))]),
				alsoIn: 0
			};
		});
		return built.map((card) => ({
			...card,
			alsoIn: built.filter(
				(other) =>
					other.conflict.id !== card.conflict.id &&
					other.sides.some((o) => card.sides.some((s) => s.block.uid === o.block.uid))
			).length
		}));
	});

	/** Where a Pendi block could go so it stops sharing the slot: just after the
	 *  LAST of the other blocks ends — not after the overlap, which still lands
	 *  inside the other event whenever that one is the longer of the two. Null
	 *  when the day has no room left, in which case no move is offered and the
	 *  block's own detail surface carries the manual path. */
	function moveTargetFor(card: Card, side: Side): number | null {
		const others = card.sides.filter((s) => s.block.uid !== side.block.uid);
		if (!others.length) return null;
		const target = Math.max(...others.map((s) => endMinOf(s.block)));
		const duration = endMinOf(side.block) - isoMin(side.block.start);
		if (target >= 1440 || target + duration > 1440) return null;
		return target;
	}

	// One action at a time — every one of them writes and then refetches the day,
	// and a second tap mid-flight would answer a clash that is already answered.
	// The sheet does NOT close itself: the page drops the card as soon as the
	// write lands (and closes the sheet when that was the last one), so answering
	// one of three leaves the other two exactly where the user was reading them.
	let busy = $state(false);
	async function run(action: () => Promise<void> | void) {
		if (busy) return;
		busy = true;
		try {
			await action();
		} finally {
			busy = false;
		}
	}

	// Sections, per CLAUDE.md, so several clashes don't scroll into a wall. A
	// single clash needs no chrome — a chevron over one item is just furniture.
	const sectioned = $derived(cards.length > 1);
	let expanded = $state<string | null>(null);
	// Opening lands on the clash that was asked for (a timeline marker names one);
	// a bare "take a look" lands on the first. `cards` is untracked so answering
	// one section doesn't yank the user back to the top of the list.
	$effect(() => {
		const wanted = focusId;
		if (open) expanded = wanted ?? untrack(() => cards[0]?.conflict.id) ?? null;
	});
	// The section that was open just got answered and is gone. Fall to whatever is
	// still waiting rather than leaving every card collapsed with no explanation.
	$effect(() => {
		const ids = cards.map((c) => c.conflict.id);
		untrack(() => {
			if (expanded && !ids.includes(expanded)) expanded = ids[0] ?? null;
		});
	});
</script>

{#snippet sideRow(side: Side)}
	{@const label = side.external
		? side.calendars
			? `From ${side.calendars}`
			: 'From a connected calendar'
		: 'In Pendi'}
	<li>
		{#if onOpenBlock}
			{@const openBlock = onOpenBlock}
			<button
				type="button"
				class="flex w-full items-baseline gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-muted/60"
				onclick={() => {
					open = false;
					openBlock(side.block);
				}}
			>
				<span class="min-w-0 flex-1 truncate text-sm font-medium">{side.block.title}</span>
				<span class="shrink-0 text-xs text-muted-foreground tabular-nums">{side.range}</span>
				<span
					class="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[11px] whitespace-nowrap text-muted-foreground"
				>
					{label}
				</span>
			</button>
		{:else}
			<div class="flex w-full items-baseline gap-2 px-2 py-1.5">
				<span class="min-w-0 flex-1 truncate text-sm font-medium">{side.block.title}</span>
				<span class="shrink-0 text-xs text-muted-foreground tabular-nums">{side.range}</span>
				<span
					class="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[11px] whitespace-nowrap text-muted-foreground"
				>
					{label}
				</span>
			</div>
		{/if}
	</li>
{/snippet}

{#snippet cardBody(card: Card)}
	{@const c = card.conflict}
	<div class="space-y-3">
		<ul class="-mx-2 space-y-0.5">
			{#each card.sides as side (side.block.uid)}
				{@render sideRow(side)}
			{/each}
		</ul>

		{#if card.alsoIn}
			<!-- One block, several clashes: the timeline shows a single mark on it
			     (the earliest), so say plainly that answering this one won't have
			     covered the rest. -->
			<p class="text-xs text-muted-foreground">
				{card.alsoIn === 1
					? 'One of these turns up in another overlap today too.'
					: `These turn up in ${card.alsoIn} more overlaps today.`}
			</p>
		{/if}

		{#if c.kind === 'suspected_duplicate'}
			<p class="text-sm leading-relaxed text-muted-foreground">
				{card.sourceNames
					? `${card.sourceNames} both sent something here.`
					: 'Two of your calendars sent something here.'}
				One meeting reaching you twice, or two different things? Pendi won't guess.
			</p>
			<div class="flex flex-wrap gap-2">
				<Button
					size="sm"
					class="gap-1.5"
					disabled={busy}
					onclick={() => run(() => onDecide(c, 'merged'))}
				>
					<Combine class="size-4" /> Same event
				</Button>
				<Button
					size="sm"
					variant="outline"
					disabled={busy}
					onclick={() => run(() => onDecide(c, 'distinct'))}
				>
					Different events
				</Button>
			</div>
		{:else if card.mine.length === 0}
			<!-- The honest case: both sides mirror rows Pendi doesn't own, so there is
			     nothing here it can genuinely fix. Say that, rather than offer an
			     action that only looks like one. -->
			<Notice variant="neutral" icon={CalendarSync}>
				<p class="leading-relaxed">
					Both of these came in from your calendars, so Pendi can't move either one. The change
					belongs in {card.sourceNames || 'the calendar they came from'} — hiding one here tidies your
					Pendi day, it doesn't move the meeting.
				</p>
			</Notice>
			<div class="flex flex-wrap gap-2">
				<Button
					size="sm"
					variant="outline"
					disabled={busy}
					onclick={() => run(() => onDecide(c, 'accepted'))}
				>
					Keep both
				</Button>
				{#each card.imported as side (side.block.uid)}
					<Button
						size="sm"
						variant="ghost"
						class="gap-1.5"
						disabled={busy}
						onclick={() => run(() => onHide(side.block))}
					>
						<EyeOff class="size-4" /> Hide “{short(side.block.title, 18)}” today
					</Button>
				{/each}
				<Button
					size="sm"
					variant="ghost"
					class="gap-1.5"
					disabled={busy}
					onclick={() => run(() => onDecide(c, 'merged'))}
				>
					<Combine class="size-4" /> These are the same event
				</Button>
			</div>
		{:else}
			{@const oneMine = card.mine[0]}
			{@const oneImported = card.imported[0]}
			<p class="text-sm leading-relaxed text-muted-foreground">
				{#if card.imported.length === 1 && oneImported}
					“{short(oneImported.block.title, 34)}” came in from {oneImported.calendars ||
						'a connected calendar'}, so Pendi leaves its time alone.
				{:else if card.imported.length > 1}
					Those came in from {card.sourceNames || 'your calendars'}, so Pendi leaves their times
					alone.
				{/if}
				{#if card.imported.length === 0}
					Both of these are Pendi's own, so either one can move.
				{:else if card.mine.length === 1 && oneMine}
					“{short(oneMine.block.title, 34)}” is Pendi's own — that's the one it can move.
				{:else}
					The rest are Pendi's own, so those are the ones it can move.
				{/if}
			</p>
			<div class="flex flex-wrap gap-2">
				{#each card.mine as side (side.block.uid)}
					{@const target = moveTargetFor(card, side)}
					{#if target != null}
						<Button
							size="sm"
							class="gap-1.5"
							disabled={busy}
							onclick={() => run(() => onMove(side.block, target))}
						>
							<MoveRight class="size-4" />
							Move “{short(side.block.title, 18)}” to {formatClock(target)}
						</Button>
					{/if}
					<Button
						size="sm"
						variant="outline"
						disabled={busy}
						onclick={() => run(() => onHide(side.block))}
					>
						Skip “{short(side.block.title, 18)}” today
					</Button>
				{/each}
				<Button
					size="sm"
					variant="ghost"
					disabled={busy}
					onclick={() => run(() => onDecide(c, 'accepted'))}
				>
					Keep both
				</Button>
			</div>
		{/if}
	</div>
{/snippet}

<ResponsiveModal
	bind:open
	title={cards.length === 1 ? 'Two things, one slot' : 'A few things share a slot'}
	description="Pendi left these exactly as they are — it only moves what it put on your day itself."
>
	{#if cards.length === 0}
		<!-- Answered from the timeline while this was open, or the day reflowed
		     underneath it. Nothing to apologise for. -->
		<p class="text-sm text-muted-foreground">Nothing left to look at here.</p>
	{:else if !sectioned}
		{@render cardBody(cards[0])}
	{:else}
		<div class="space-y-1">
			{#each cards as card (card.conflict.id)}
				{@const isOpen = expanded === card.conflict.id}
				<Collapsible.Root
					open={isOpen}
					onOpenChange={(v: boolean) => (expanded = v ? card.conflict.id : null)}
					class="border-b border-border/60 pb-2 last:border-b-0"
				>
					<Collapsible.Trigger class="flex w-full items-center gap-2 py-1.5 text-left">
						<ChevronDown
							class="size-4 shrink-0 text-muted-foreground transition-transform duration-200 {isOpen
								? ''
								: '-rotate-90'}"
						/>
						{#if card.conflict.kind === 'suspected_duplicate'}
							<Copy class="size-4 shrink-0 text-muted-foreground" />
						{:else}
							<Layers class="size-4 shrink-0 text-muted-foreground" />
						{/if}
						<span class="min-w-0 shrink-0 text-sm font-medium tabular-nums">{card.span}</span>
						<span class="min-w-0 flex-1 truncate text-right text-xs text-muted-foreground">
							{card.sides.map((s) => short(s.block.title, 14)).join(' · ')}
						</span>
					</Collapsible.Trigger>
					<Collapsible.Content class="pt-1 pb-2">
						{@render cardBody(card)}
					</Collapsible.Content>
				</Collapsible.Root>
			{/each}
		</div>
	{/if}
</ResponsiveModal>
