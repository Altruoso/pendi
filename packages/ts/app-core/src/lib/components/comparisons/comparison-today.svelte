<script lang="ts">
	// "How are we all doing right now" — everyone in the comparison, with a face, a
	// name, and today. Nobody is ranked: rows keep the server's member order, and
	// every bar is scaled to its OWN person's criterion (`todayReference`, argued in
	// docs/COMPARISONS.md).
	import type { Snippet } from 'svelte';
	import {
		isComparisonWatcher,
		type ComparisonMemberSeries,
		type PublicUser,
		type TrackerComparison
	} from '@pendi/types';
	import { comparisons } from '$lib/comparisons.svelte.js';
	import {
		memberUnit,
		seriesColors,
		todayBar,
		todayReference,
		todayWindowStart,
		type TodayReference
	} from '$lib/comparison-view.js';
	import { localDateStr } from '$lib/local-date.js';
	import AvatarChip from '$lib/components/circles/avatar-chip.svelte';
	import SeriesTrouble from './series-trouble.svelte';

	let {
		comparison,
		currentUserId,
		limit,
		mineAction
	}: {
		comparison: TrackerComparison;
		currentUserId: string;
		/** Absent draws everybody. */
		limit?: number;
		/** Rendered at the end of the VIEWER's own row, and nobody else's. */
		mineAction?: Snippet;
	} = $props();

	// A fortnight ending TODAY, this surface's own window. Asking for a single day
	// would make every `typical` in the response today's own number, which is no
	// reference at all.
	const today = localDateStr();
	const from = todayWindowStart(today);
	const res = $derived(comparisons.series(comparison.id, from, today));

	/** The read is OVER with nothing to draw, which `res` alone cannot tell from one
	 *  still in flight — both are `undefined`. `null` is deliberately not this: it is
	 *  the settled "no comparison backend in this mode". */
	const seriesFailed = $derived(
		res === undefined && comparisons.seriesSettled(comparison.id, from, today)
	);

	const colors = $derived(
		seriesColors(
			comparison.members.map((m) => m.user.id),
			currentUserId
		)
	);

	const firstName = (n: string) => n.trim().split(/\s+/)[0] || n;
	const nameOf = (u: PublicUser) => (u.id === currentUserId ? 'You' : firstName(u.name));

	/** A bound participant can still be absent from a `series` that is capped and
	 *  per-viewer, and that is a gap to say NOTHING about, not a zero. */
	const seriesFor = (userId: string) => res?.series.find((s) => s.userId === userId);

	/** The unit is passed in rather than read off the comparison: printing 3 litres
	 *  as "3 cups" is the one mistake this shape exists to make unreachable. */
	const withUnit = (n: number, unit: string | undefined) => `${n}${unit ? ` ${unit}` : ''}`;

	/**
	 * **All three channels of a row key off this one value — the words, the geometry
	 * and the aria-label — never off `comparison.target` or `comparison.unit`.** A
	 * goal of ZERO is why: it is a real thing to have set, it cannot be a
	 * denominator, and the reference falls through to the ordinary day, so a row
	 * branching on the target says "3 of 0 cigarettes" over a bar measuring
	 * something else.
	 *
	 * Quadratic in the member count and left so deliberately: the series is capped
	 * at fifty.
	 */
	const referenceFor = (s: ComparisonMemberSeries | undefined): TodayReference | undefined =>
		todayReference(s, res?.series, comparison.unit);

	/** The same number, denominator and unit a sighted reader gets. The ordinary-day
	 *  case names the reference in words because nothing on the track marks it. */
	function barLabel(
		name: string,
		value: number,
		unit: string | undefined,
		ref: TodayReference | undefined
	): string {
		if (!ref) return `${name}: ${withUnit(value, unit)} today`;
		return ref.kind === 'goal'
			? `${name}: ${value} of ${withUnit(ref.value, unit)} today`
			: `${name}: ${withUnit(value, unit)} today; an ordinary day here is about ${withUnit(
					ref.value,
					unit
				)}`;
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
		{@const s =
			m.status === 'accepted' && !watching && m.hasBound ? seriesFor(m.user.id) : undefined}
		<!-- Undefined for a day with no log, which is never a logged zero. -->
		{@const value = s?.counts[today]}
		{@const ref = referenceFor(s)}
		{@const unit = ref?.unit ?? memberUnit(s, comparison.unit)}
		<!-- No value, no bar: an empty track would state a measurement nobody made. -->
		{@const bar = value === undefined ? null : todayBar(value, ref)}
		<div class="flex items-center gap-2.5">
			<AvatarChip user={m.user} class="size-8 shrink-0" />
			<div class="min-w-0 flex-1">
				<div class="flex items-baseline gap-1.5">
					{#if m.status === 'accepted' && !watching}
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
						{:else if res === undefined || !s}
							&nbsp;
						{:else if value === undefined}
							<!-- Never "0 of 12 cups": a day with nothing in it yet has not
							     happened, rather than fallen short of anything. -->
							Nothing yet
						{:else if ref?.kind === 'goal'}
							{value} of {withUnit(ref.value, unit)}
						{:else}
							<!-- A different KIND of row, not an emptier one: never "no goal yet",
							     which would make having one the expected state. -->
							{withUnit(value, unit)}
						{/if}
					</span>
				</div>
				<!-- Two tests rather than one, so the type checker can see the value behind
				     the geometry is a number. -->
				{#if value !== undefined && bar}
					<div
						data-slot="meter-track"
						class="relative mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted"
						role="img"
						aria-label={barLabel(nameOf(m.user), value, unit, ref)}
					>
						<div
							class="absolute inset-y-0 left-0 rounded-full"
							style="background: {colors[m.user.id]}; width: {bar.fillPct}%"
						></div>
						{#if bar.overPct > 0}
							<!-- Past it: hollow. Never red, never a medal — the number beside the
							     bar already says exactly how far. -->
							<div
								class="absolute inset-y-0 rounded-full border"
								style="border-color: {colors[
									m.user.id
								]}; left: {bar.referencePct}%; width: {bar.overPct}%"
							></div>
						{/if}
						{#if bar.kind === 'goal'}
							<!-- ONLY for a real goal, this member's own. An ordinary day is a
							     scale, not something anybody set, and a tick at it would invent a
							     target out of what people happen to do. -->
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
	{#if seriesFailed}
		<!-- The blank rows above explained in this surface's own words: what is
		     missing here is where everyone has got to today, not a span of days. -->
		<SeriesTrouble comparisonId={comparison.id} what="how everyone is doing today" />
	{/if}
</div>
