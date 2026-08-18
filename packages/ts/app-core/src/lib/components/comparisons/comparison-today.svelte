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
	//    value, and every bar is scaled to its OWN person's criterion — their
	//    resolved goal, or an ordinary day among the people counting in the same
	//    unit. So "8 of 12 cups" sits above "3 of 8 litres" and each sentence is
	//    true of the person who owns it. What makes the column readable is that
	//    the GEOMETRY is shared even though the denominators are not: the headroom
	//    is fixed, so the reference lands at the same place on every track and the
	//    picture is "how far through your own day are you", never "who is ahead".
	//    `todayReference` holds the whole argument for why a median can carry the
	//    fallback and a maximum cannot, why the electorate is per-unit, and why a
	//    goal of zero is a statement rather than a scale.
	//  - **A watcher is doing something generous.** They read as watching along,
	//    never as a participant with an empty bar and never as a shortfall.
	//  - **Absence is absence.** An un-logged day is "Nothing yet", not a zero and
	//    not a judgement; the day is not over. It is never "0 of 12 cups" either —
	//    at 7am that is a small accusation about a day that has not happened.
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

	/**
	 * This surface's read is OVER and there is nothing to draw — a failure, as
	 * opposed to one still in flight, which `res` alone cannot tell apart because
	 * both are `undefined`.
	 *
	 * It carries its OWN notice rather than leaning on the chart's, and that is
	 * the whole reason it is here: the window above is this surface's alone, so
	 * on the full view it can fail while the chart's window succeeds. Every row
	 * then sat at a blank with no notice anywhere on the page and nothing to
	 * press — the silent blank the marker exists to end, one read over. `null` is
	 * deliberately not this: it is the settled "no comparison backend in this
	 * mode", which draws nothing at all.
	 */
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

	/** This member's numbers, when the response carries any for them. A bound
	 *  participant can still be absent from `series` — it is capped, and it is
	 *  per-viewer — and that is a gap to say NOTHING about, not a zero. */
	const seriesFor = (userId: string) => res?.series.find((s) => s.userId === userId);

	/** A number said in the unit it was counted in. The unit is per member now, so
	 *  it is always passed in rather than read off the comparison: printing 3
	 *  litres as "3 cups" is the one mistake this whole shape exists to make
	 *  unreachable. */
	const withUnit = (n: number, unit: string | undefined) => `${n}${unit ? ` ${unit}` : ''}`;

	/**
	 * What ONE row is drawn against — that member's own resolved goal, or, when
	 * they have none, an ordinary day among the people counting in their unit.
	 *
	 * Per row, deliberately. A single group-wide reference imposed one unit and
	 * one denominator on everybody, which stopped being true the moment members
	 * started carrying criteria of their own: it printed somebody's litres against
	 * the group's twelve cups. The column still reads as a column because the
	 * geometry is shared — the headroom is fixed, so every reference lands at the
	 * same place on every track — while each sentence belongs to its own person.
	 *
	 * **All three channels of a row key off this one value — the words, the
	 * geometry and the aria-label — and never off `comparison.target` or
	 * `comparison.unit`.** A goal of ZERO is why for the first: it is a real thing
	 * to have set (an abstinence or reduction goal), it cannot be a denominator,
	 * and the reference falls through to the ordinary day. Branch the text on a
	 * target instead and a row says "3 of 0 cigarettes" over a bar measuring
	 * something else entirely, with the screen reader announcing a third thing
	 * again — and label it with the shared unit and Sam's 3 litres is announced as
	 * 3 cups.
	 *
	 * Called once per row, and each call walks the response's series to find that
	 * row's unit-mates — quadratic in the member count, and deliberately left
	 * that way. The series is capped at fifty and the compact card draws a
	 * handful, so the whole page is a few thousand comparisons of two strings;
	 * memoising it would trade that for a cache whose invalidation is one more
	 * thing to get wrong on a surface whose entire job is not to lie.
	 */
	const referenceFor = (s: ComparisonMemberSeries | undefined): TodayReference | undefined =>
		todayReference(s, res?.series, comparison.unit);

	/**
	 * The bar said out loud, in the same terms it is drawn in — the same number,
	 * the same denominator and the same unit a sighted reader gets.
	 *
	 * The ordinary-day case names the reference because nothing on the track marks
	 * it: sighted readers see where the solid stops, and this is that fact in
	 * words. "Here" means among the people counting the same way, which is the
	 * only group the number was taken over.
	 */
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
		<!-- This member's own numbers and their own criterion. A pending invitee, a
		     watcher and somebody who has not bound anything all have none, and a row
		     with no series says nothing about numbers at all. -->
		{@const s =
			m.status === 'accepted' && !watching && m.hasBound ? seriesFor(m.user.id) : undefined}
		<!-- Today's value — the last day of the window, read straight out of
		     `counts` rather than fetched separately. Undefined for a day with no
		     log, which is never the same thing as a logged zero. -->
		{@const value = s?.counts[today]}
		{@const ref = referenceFor(s)}
		<!-- The unit this row speaks, read off the reference so the words, the
		     geometry and the label cannot drift; `memberUnit` is the same answer for
		     a row that has no reference to read it from. -->
		{@const unit = ref?.unit ?? memberUnit(s, comparison.unit)}
		<!-- No value, no bar: an un-logged day is a gap, and an empty track would
		     state a measurement nobody made. The words say it instead. -->
		{@const bar = value === undefined ? null : todayBar(value, ref)}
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
						{:else if res === undefined || !s}
							&nbsp;
						{:else if value === undefined}
							<!-- Never "0 of 12 cups": a day with nothing in it yet is a day
							     that has not happened, not a day that fell short of anything. -->
							Nothing yet
						{:else if ref?.kind === 'goal'}
							{value} of {withUnit(ref.value, unit)}
						{:else}
							<!-- No goal of their own and none the group's default reaches: a
							     plain number in their own unit. A different KIND of row, not
							     an emptier one — and never "no goal yet", which would make
							     having one the expected state. -->
							{withUnit(value, unit)}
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
						aria-label={barLabel(nameOf(m.user), value, unit, ref)}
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
							<!-- The goal line, and ONLY for a real goal — this member's own.
							     An ordinary day is a scale, not something anybody set; drawing
							     a tick at it would invent a target out of what people happen to
							     do, which is the one reading this surface must not offer. So a
							     row with no goal is visibly a DIFFERENT kind of row rather than
							     an emptier one, and nothing marks it as missing anything.
							     Where the solid stops is where the tick sits, and the fixed
							     headroom puts that at the same place on every row, so the
							     column lines up even though the denominators do not. -->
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
		<!-- The blank rows above explained, in this surface's own words: what is
		     missing here is where everyone has got to today, not a span of days.
		     The retry asks for every window this comparison has open, so pressing
		     it also fixes a chart that failed alongside. -->
		<SeriesTrouble comparisonId={comparison.id} what="how everyone is doing today" />
	{/if}
</div>
