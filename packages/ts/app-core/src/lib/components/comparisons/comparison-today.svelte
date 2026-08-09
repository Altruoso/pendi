<script lang="ts">
	// "How are we all doing right now" — everyone in the comparison, with a face,
	// a name, and today.
	//
	// Where the chart is a shape you read over a window, this is a glance you take
	// in the morning and again after lunch. It is the same meter row `needs-bars`
	// draws, and it inherits that component's ethos wholesale: the fill up to the
	// shared goal is solid, the stretch past it is hollow, and neither is a
	// verdict. Somebody over the goal is not scolded and not decorated — they are
	// simply past it, which is the whole of what the number says.
	//
	// Three rules this surface exists to keep:
	//
	//  - **Nobody is ranked.** Rows are the server's member order, never sorted by
	//    value, and every bar is scaled to the SAME shared goal so the picture is
	//    "how far along against the thing we agreed" and never "who is winning".
	//    With no goal there is no bar at all, only each person's count, because a
	//    bar with no goal needs a denominator and the only one available is
	//    somebody's number — which is a leaderboard however it is drawn.
	//  - **A watcher is doing something generous.** They read as watching along,
	//    never as a participant with an empty bar and never as a shortfall.
	//  - **Absence is absence.** An un-logged day is "Nothing yet", not a zero and
	//    not a judgement; the day is not over.
	import type { Snippet } from 'svelte';
	import { isComparisonWatcher, type PublicUser, type TrackerComparison } from '@pendi/types';
	import { comparisons } from '$lib/comparisons.svelte.js';
	import { goalBar, seriesColors } from '$lib/comparison-view.js';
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

	// One day, asked for as its own window rather than read out of whatever the
	// chart happens to be showing. The store dedupes and caches it, so the cost is
	// one small request; the gain is that this surface says the same thing on a
	// card that fetches nothing else and on a page showing ninety days.
	const today = localDateStr();
	const res = $derived(comparisons.series(comparison.id, today, today));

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
	/** Today's value, or undefined for a day with no log — which is never the
	 *  same thing as a logged zero. */
	const valueOf = (userId: string): number | undefined => seriesFor(userId)?.counts[today];

	const withUnit = (n: number) => `${n}${comparison.unit ? ` ${comparison.unit}` : ''}`;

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
		{@const bar = value === undefined ? null : goalBar(value, comparison.target)}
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
						{:else if comparison.target !== undefined}
							{value} of {withUnit(comparison.target)}
						{:else}
							{withUnit(value)}
						{/if}
					</span>
				</div>
				{#if bar}
					<div
						data-slot="meter-track"
						class="relative mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted"
						role="img"
						aria-label="{nameOf(m.user)}: {value} of {withUnit(comparison.target ?? 0)} today"
					>
						<!-- Up to the goal: solid. -->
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
								]}; left: {bar.targetPct}%; width: {bar.overPct}%"
							></div>
						{/if}
						<div
							class="absolute inset-y-0 w-px opacity-70"
							style="background: {colors[m.user.id]}; left: {bar.targetPct}%"
							aria-hidden="true"
						></div>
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
