<script lang="ts">
	// "How are we all doing right now" — everyone in the comparison, with a face,
	// a name, and today.
	//
	// Where the chart is a shape you read over a window, this is a glance you take
	// in the morning and again after lunch. It is the same meter row `needs-bars`
	// draws, and it inherits that component's ethos wholesale: the fill up to the
	// reference is solid, the stretch past it is hollow, and neither is a verdict.
	// Somebody over it is not scolded and not decorated — they are simply past it,
	// which is the whole of what the number says.
	//
	// Three rules this surface exists to keep:
	//
	//  - **Nobody is ranked.** Rows are the server's member order, never sorted by
	//    value, and every bar is scaled to the SAME reference so the picture is
	//    "how far along against the thing we're looking at" and never "who is
	//    winning". That reference is the shared goal when the group agreed on one
	//    a day can be measured against, and otherwise the group's own ordinary
	//    day — never anybody's largest number, which would be a leaderboard
	//    however it is drawn. `todayReference` holds the whole argument for why a
	//    median can carry this and a maximum cannot, and why a goal of zero is an
	//    agreement rather than a scale.
	//  - **A watcher is doing something generous.** They read as watching along,
	//    never as a participant with an empty bar and never as a shortfall.
	//  - **Absence is absence.** An un-logged day is "Nothing yet", not a zero and
	//    not a judgement; the day is not over.
	import type { Snippet } from 'svelte';
	import { isComparisonWatcher, type PublicUser, type TrackerComparison } from '@pendi/types';
	import { comparisons } from '$lib/comparisons.svelte.js';
	import {
		seriesColors,
		todayBar,
		todayReference,
		todayWindowStart
	} from '$lib/comparison-view.js';
	import { localDateStr } from '$lib/local-date.js';
	import AvatarChip from '$lib/components/circles/avatar-chip.svelte';

	let {
		comparison,
		currentUserId,
		limit,
		mineAction
	}: {
		comparison: TrackerComparison;
		currentUserId: string;
		/** Show at most this many rows, with a quiet line saying how many are not
		 *  drawn. For the compact card; the full view shows everybody. */
		limit?: number;
		/** Rendered at the end of the VIEWER's own row — "change your tracker",
		 *  "put one in too". Nobody else's row carries a control. */
		mineAction?: Snippet;
	} = $props();

	// A fortnight ending TODAY, asked for as its own window rather than read out of
	// whatever the chart happens to be showing — so this surface says the same
	// thing on a card that fetches nothing else and on a page showing ninety days.
	// One request carries both facts these rows need: today's own value, and the
	// history behind it that says what an ordinary day looks like here. Asking for
	// a single day instead would make every `typical` in the response today's own
	// number, which is no reference at all. The store dedupes and caches by
	// `id|from|to`, and the compact card's chart covers the same fourteen days, so
	// its two views cost one response between them.
	const today = localDateStr();
	const from = todayWindowStart(today);
	const res = $derived(comparisons.series(comparison.id, from, today));

	const colors = $derived(
		seriesColors(
			comparison.members.map((m) => m.user.id),
			currentUserId
		)
	);

	const firstName = (n: string) => n.trim().split(/\s+/)[0] || n;
	const nameOf = (u: PublicUser) => (u.id === currentUserId ? 'You' : firstName(u.name));

	/** This member's numbers, when the response carries any for them. A bound
	 *  participant can still be absent from `series` — it is capped, and it is
	 *  per-viewer — and that is a gap to say NOTHING about, not a zero. */
	const seriesFor = (userId: string) => res?.series.find((s) => s.userId === userId);
	/** Today's value — the last day of the window, read straight out of `counts`
	 *  rather than fetched separately. Undefined for a day with no log, which is
	 *  never the same thing as a logged zero. */
	const valueOf = (userId: string): number | undefined => seriesFor(userId)?.counts[today];

	const withUnit = (n: number) => `${n}${comparison.unit ? ` ${comparison.unit}` : ''}`;

	/**
	 * What every row here is drawn against — the shared goal, or, when the group
	 * agreed on none they can measure against, their own ordinary day.
	 *
	 * Derived ONCE from the response and never per row: a bar scaled to something
	 * of its own would be a meter that happens to sit near other meters, and
	 * reading down the column would say nothing true at all.
	 *
	 * **All three channels of a row key off this one value — the words, the
	 * geometry and the label — and never off `comparison.target` directly.** A
	 * goal of ZERO is why: it is a real agreement (`target: 0`, an abstinence or
	 * reduction group) that no bar can be scaled to, so `todayReference` falls
	 * through to the ordinary day. Branch the text on the target instead and the
	 * row says "3 of 0 cigarettes" over a bar measuring something else entirely,
	 * with the screen reader announcing a third thing again.
	 */
	const reference = $derived(todayReference(comparison.target, res?.series));

	/** The bar said out loud, in the same terms it is drawn in. The ordinary-day
	 *  case names the reference because nothing on the track marks it — sighted
	 *  readers see where the solid stops, and this is that fact in words. */
	function barLabel(name: string, value: number): string {
		if (!reference) return `${name}: ${withUnit(value)} today`;
		return reference.kind === 'goal'
			? `${name}: ${value} of ${withUnit(reference.value)} today`
			: `${name}: ${withUnit(value)} today; an ordinary day here is about ${withUnit(reference.value)}`;
	}

	const shown = $derived(
		limit === undefined ? comparison.members : comparison.members.slice(0, limit)
	);
	const hidden = $derived(comparison.members.length - shown.length);
</script>

<div class="space-y-2.5">
	{#each shown as m (m.user.id)}
		{@const isMe = m.user.id === currentUserId}
		{@const watching = isComparisonWatcher(m.kind)}
		{@const value =
			m.status === 'accepted' && !watching && m.hasBound ? valueOf(m.user.id) : undefined}
		<!-- No value, no bar: an un-logged day is a gap, and an empty track would
		     state a measurement nobody made. The words say it instead. -->
		{@const bar = value === undefined ? null : todayBar(value, reference)}
		<div class="flex items-center gap-2.5">
			<AvatarChip user={m.user} class="size-8 shrink-0" />
			<div class="min-w-0 flex-1">
				<div class="flex items-baseline gap-1.5">
					{#if m.status === 'accepted' && !watching}
						<!-- Their colour, so a person is the same person here and on the
						     chart. Assigned by member order and never by anybody's numbers. -->
						<span
							class="size-2 shrink-0 translate-y-px rounded-full"
							style="background: {colors[m.user.id]}"
							aria-hidden="true"
						></span>
					{/if}
					<span class="min-w-0 truncate text-sm font-medium">{nameOf(m.user)}</span>
					<span
						class="min-w-0 flex-1 truncate text-right text-xs text-muted-foreground tabular-nums"
					>
						{#if m.status === 'pending'}
							Not in yet
						{:else if watching}
							Watching along
						{:else if !m.hasBound}
							No tracker in yet
						{:else if res === undefined || !seriesFor(m.user.id)}
							&nbsp;
						{:else if value === undefined}
							Nothing yet
						{:else if reference?.kind === 'goal'}
							{value} of {withUnit(reference.value)}
						{:else}
							{withUnit(value)}
						{/if}
					</span>
				</div>
				<!-- A bar needs both halves: a day to draw, and something to draw it
				     against. Spelled as two tests rather than one so the type checker can
				     see the value behind the geometry is a number. -->
				{#if value !== undefined && bar}
					<div
						data-slot="meter-track"
						class="relative mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted"
						role="img"
						aria-label={barLabel(nameOf(m.user), value)}
					>
						<!-- Up to the reference: solid. -->
						<div
							class="absolute inset-y-0 left-0 rounded-full"
							style="background: {colors[m.user.id]}; width: {bar.fillPct}%"
						></div>
						{#if bar.overPct > 0}
							<!-- Past it: hollow. Never red, never a medal — the number beside
							     the bar already says exactly how far, including when the
							     stretch runs off the end of the track. -->
							<div
								class="absolute inset-y-0 rounded-full border"
								style="border-color: {colors[
									m.user.id
								]}; left: {bar.referencePct}%; width: {bar.overPct}%"
							></div>
						{/if}
						{#if bar.kind === 'goal'}
							<!-- The goal line, and ONLY for a real goal. The group's ordinary
							     day is a scale, not something anybody agreed to; drawing a tick
							     at it would invent a target out of what people happen to do,
							     which is the one reading this surface must not offer. Where the
							     solid stops is where it sits, and it sits at the same place on
							     every row, so the column still lines up. -->
							<div
								class="absolute inset-y-0 w-px opacity-70"
								style="background: {colors[m.user.id]}; left: {bar.referencePct}%"
								aria-hidden="true"
							></div>
						{/if}
					</div>
				{/if}
			</div>
			{#if isMe && mineAction}
				<div class="shrink-0">{@render mineAction()}</div>
			{/if}
		</div>
	{/each}
	{#if hidden > 0}
		<p class="text-xs text-muted-foreground">
			{hidden} more {hidden === 1 ? 'person' : 'people'} in this one.
		</p>
	{/if}
</div>
