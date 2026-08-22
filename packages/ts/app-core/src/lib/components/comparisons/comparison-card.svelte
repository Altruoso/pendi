<script lang="ts">
	// One comparison, compact, on the page where the relationship already lives —
	// either where everyone is TODAY or the shape of the last fortnight, as a
	// control rather than a stack. docs/COMPARISONS.md is the doc of record.
	//
	// Two states: an offer waiting on you carries its own buttons and no link at
	// all; once you are in, the HEADER is the link and the body is not.
	import { toast } from 'svelte-sonner';
	import type { TrackerComparison } from '@pendi/types';
	import { Button } from '@pendi/ui/button';
	import ComparisonChart, { type ComparisonChartSeries } from '@pendi/ui/comparison-chart';
	import SegmentedControl from '@pendi/ui/segmented-control';
	import { Plus } from '@lucide/svelte';
	import { parseDate } from '@internationalized/date';
	import { comparisons } from '$lib/comparisons.svelte.js';
	import { isGone } from '$lib/api-errors.js';
	import { errorMessage } from '$lib/error-message.js';
	import {
		invitedAs,
		isPendingFor,
		isWatchingOnly,
		needsATracker,
		NOT_HERE_ANYMORE,
		notInYet,
		seriesColors,
		TODAY_WINDOW_DAYS,
		viewerRow
	} from '$lib/comparison-view.js';
	import { localDateStr } from '$lib/local-date.js';
	import AvatarChip from '$lib/components/circles/avatar-chip.svelte';
	import BindTrackerModal from './bind-tracker-modal.svelte';
	import ComparisonToday from './comparison-today.svelte';
	import SeriesTrouble from './series-trouble.svelte';
	import { memberAvatars } from './member-avatars.svelte.js';

	let {
		comparison,
		currentUserId,
		days = TODAY_WINDOW_DAYS
	}: {
		comparison: TrackerComparison;
		currentUserId: string;
		/** Window the card's chart covers. The shared constant rather than `14`
		 *  because the store keys `series` by `id|from|to`: while this matches the
		 *  Today rows' window the card's two views cost ONE response, and any other
		 *  value splits the key and fetches twice for one comparison. */
		days?: number;
	} = $props();

	/** How many people the compact Today list draws before it says how many more
	 *  are inside. */
	const TODAY_ROWS = 4;

	const to = localDateStr();
	const from = $derived(
		parseDate(to)
			.subtract({ days: days - 1 })
			.toString()
	);

	/** Only ever 'today' or 'back'. The control below hands back '' when the lit
	 *  chip is tapped again, and an empty value matches no branch, so the body
	 *  falls through to the loading skeleton and animates forever. */
	let view = $state('today');

	const mine = $derived(viewerRow(comparison, currentUserId));
	const pending = $derived(isPendingFor(comparison, currentUserId));
	const unbound = $derived(needsATracker(comparison, currentUserId));
	const needsMe = $derived(pending || unbound);
	const watchingOnly = $derived(isWatchingOnly(comparison, currentUserId));
	const asWatcher = $derived(pending && invitedAs(comparison, currentUserId) === 'watcher');
	const waiting = $derived(notInYet(comparison).filter((m) => m.user.id !== currentUserId));

	// Gated on `needsMe` because asking for a series before answering the offer is
	// a read of other people's days without consenting to share any of your own.
	const res = $derived(
		needsMe || view !== 'back' ? undefined : comparisons.series(comparison.id, from, to)
	);

	/** The read is OVER with nothing to draw, which `res` alone cannot tell from
	 *  one still in flight — both are `undefined`. `null` is deliberately not
	 *  this: it is a mode with no comparison backend, which draws nothing. */
	const seriesFailed = $derived(
		res === undefined && comparisons.seriesSettled(comparison.id, from, to)
	);

	const colors = $derived(
		seriesColors(
			comparison.members.map((m) => m.user.id),
			currentUserId
		)
	);
	const avatars = memberAvatars(() => comparison.members.map((m) => m.user));
	const firstName = (n: string) => n.trim().split(/\s+/)[0] || n;
	const nameOf = (userId: string) =>
		userId === currentUserId
			? 'You'
			: firstName(comparison.members.find((m) => m.user.id === userId)?.user.name ?? 'Someone');

	// The same map as the full view's, field for field: a card and a page drawing
	// one person's line differently is two answers to one question.
	//
	// **The return type is annotated on the CALLBACK, not on `chartSeries`.** Left
	// inferred the literal is merely structurally assignable, so a field the chart
	// renames or re-types is discarded silently and fraction mode stops engaging
	// with nothing to see; annotating the variable does not close it either, since
	// `$derived` infers its own generic first and costs the literal the freshness
	// excess-property checking needs.
	const chartSeries = $derived(
		(res?.series ?? []).map(
			(s): ComparisonChartSeries => ({
				userId: s.userId,
				label: nameOf(s.userId),
				color: colors[s.userId],
				avatarUrl: avatars[s.userId] ?? null,
				counts: s.counts,
				typical: s.typical,
				total: s.total,
				aboveAxis: s.aboveAxis,
				unit: s.unit,
				goal: s.goal
			})
		)
	);

	let pickOpen = $state(false);
	let busy = $state(false);

	/** Three moments, two wire calls: answering an offer, swapping the tracker
	 *  already in, and a watcher putting one in for the first time — which makes
	 *  them a participant with no promotion step. The last two are one `bind`. */
	async function choose(trackerId: string) {
		// Captured BEFORE the await: the store absorbs the answer, so by the time
		// this resolves the viewer is already a participant and the state that
		// decides which sentence to say has moved on.
		const wasWatching = watchingOnly;
		busy = true;
		try {
			if (pending) {
				await comparisons.accept(comparison.id, { trackerId });
				toast.success("You're in 🧡");
			} else {
				await comparisons.bind(comparison.id, { trackerId });
				toast.success(wasWatching ? "You're comparing alongside them now 🧡" : 'Tracker set.');
			}
			pickOpen = false;
		} catch (e) {
			toast.error(isGone(e) ? NOT_HERE_ANYMORE : errorMessage(e, "Couldn't save that just now."));
		} finally {
			busy = false;
		}
	}

	/** Accepting an invitation to WATCH: no tracker, because the yes is all of it. */
	async function startWatching() {
		busy = true;
		try {
			await comparisons.accept(comparison.id, {});
			toast.success("You're watching along 🧡");
		} catch (e) {
			toast.error(isGone(e) ? NOT_HERE_ANYMORE : errorMessage(e, "Couldn't respond just now."));
		} finally {
			busy = false;
		}
	}

	async function decline() {
		try {
			await comparisons.decline(comparison.id);
		} catch (e) {
			toast.error(isGone(e) ? NOT_HERE_ANYMORE : errorMessage(e, "Couldn't respond just now."));
		}
	}
</script>

{#snippet head()}
	<div class="flex min-w-0 flex-1 items-center gap-2">
		<span class="text-lg leading-none">{comparison.emoji ?? '📊'}</span>
		<span class="min-w-0 flex-1">
			<span class="block truncate text-sm font-medium">{comparison.name}</span>
			{#if comparison.target !== undefined}
				<span class="block truncate text-xs text-muted-foreground">
					Shared goal · {comparison.target}{comparison.unit ? ` ${comparison.unit}` : ''} a day
				</span>
			{/if}
		</span>
		<span class="flex shrink-0 -space-x-1.5">
			{#each comparison.members.filter((m) => m.status === 'accepted').slice(0, 4) as m (m.user.id)}
				<AvatarChip user={m.user} class="size-6 ring-2 ring-card" />
			{/each}
		</span>
	</div>
{/snippet}

<!-- This route-less package can't type-resolve the dynamic route's params. -->
<!-- eslint-disable svelte/no-navigation-without-resolve -->
{#if needsMe}
	<div class="space-y-2.5 rounded-xl border p-3">
		{@render head()}
		<p class="text-xs text-muted-foreground">
			{#if asWatcher}
				An invitation to follow along. You'd see how this is going and put nothing in.
			{:else if pending}
				<!-- Deliberately names nobody. The only field that looks like an author
				     is `owner`, and it is the historical CREATOR — never reassigned, so
				     it happily names someone who has since left, and attributing the
				     invitation to it would credit a person who is no longer even here.
				     This card also already sits on the friend's or circle's page, which
				     says who it is with far better than a name here would. -->
				An invitation to track this together. Pick one of your trackers and you're in.
			{:else}
				Pick which of your trackers counts here.
			{/if}
		</p>
		<div class="flex flex-wrap gap-2">
			{#if asWatcher}
				<Button size="sm" disabled={busy} onclick={startWatching}>
					{busy ? 'One moment…' : 'Start watching'}
				</Button>
			{:else}
				<!-- Same words as the requests inbox, which offers the same moment. -->
				<Button size="sm" onclick={() => (pickOpen = true)}>Pick a tracker</Button>
			{/if}
			{#if pending}
				<Button size="sm" variant="ghost" onclick={decline}>Not now</Button>
			{/if}
		</div>
	</div>
{:else}
	<div class="space-y-2.5 rounded-xl border p-3">
		<!-- The HEADER is the link and the body is not: the body holds the view
		     switch and the chart's legend toggles, and a click on "hide Sam's line"
		     inside an anchor bubbles to it and navigates away. -->
		<a
			href={`/social/compare/${comparison.id}`}
			class="-m-1 flex min-h-9 items-center rounded-lg p-1 transition-colors hover:bg-muted/40"
		>
			{@render head()}
		</a>
		<SegmentedControl
			bind:value={view}
			onValueChange={(v) => {
				// The control allows deselecting, which means nothing here — there is no
				// third view, so '' falls back rather than matching no branch at all.
				if (!v) view = 'today';
			}}
			items={[
				{ value: 'today', label: 'Today' },
				{ value: 'back', label: 'Looking back' }
			]}
			size="sm"
			aria-label="What to show for {comparison.name}"
		/>
		{#if view === 'today'}
			<ComparisonToday {comparison} {currentUserId} limit={TODAY_ROWS} />
		{:else if res}
			<ComparisonChart
				series={chartSeries}
				band={res.band}
				outlierPoints={res.outlierPoints}
				from={res.from}
				to={res.to}
				unit={comparison.unit}
				target={comparison.target}
				ariaLabel={`${comparison.name} per day, last ${days} days`}
				class="h-16"
			/>
		{:else if seriesFailed}
			<!-- Ahead of the skeleton on purpose: both states read `undefined` off
			     `res`, and the skeleton is only honest while something is in flight. -->
			<SeriesTrouble comparisonId={comparison.id} what={`the last ${days} days`} />
		{:else if res === undefined}
			<div class="h-16 animate-pulse rounded-lg bg-muted"></div>
		{/if}
		{#if view === 'back' && waiting.length}
			<!-- Only under the chart: the Today list already gives everyone not in yet
			     a row of their own, and saying it twice turns a neutral fact into a
			     nudge about people who owe nobody an answer. -->
			<p class="text-xs text-muted-foreground">
				{waiting.length === 1 ? `${firstName(waiting[0].user.name)} is` : `${waiting.length} are`} not
				in yet.
			</p>
		{/if}
		{#if watchingOnly}
			<!-- OUTSIDE both view branches and outside the header anchor: the compact
			     Today list is capped at TODAY_ROWS, so a row-bound control vanishes for
			     anyone far enough down the member order and again on Looking back, and
			     a button inside an anchor never gets to act.
			     There is no control for the REVERSE on purpose — everybody else agreed
			     to an arrangement with a known set of people contributing. Stepping out
			     is the honest exit and lives in the full view. -->
			<Button
				size="sm"
				variant="ghost"
				class="-ml-2.5 gap-1.5"
				aria-label="Put one in too for {comparison.name}"
				onclick={() => (pickOpen = true)}
			>
				<Plus class="size-3.5" /> Put one in too
			</Button>
		{/if}
	</div>
{/if}

<!-- One modal for all three moments, word for word the same as the full view's
     two. These describe the MOMENT only; what binding SHARES is said once, by the
     picker, under the list, for every door into contributing. -->
<BindTrackerModal
	bind:open={pickOpen}
	title={pending
		? `Join “${comparison.name}”`
		: watchingOnly
			? `Put a tracker into “${comparison.name}”`
			: `Your tracker for “${comparison.name}”`}
	description={pending
		? 'You can change it later, or step out any time.'
		: watchingOnly
			? "You'll be comparing alongside them from now on."
			: 'Change it whenever you like.'}
	initialTrackerId={mine?.trackerId}
	confirmLabel={pending || watchingOnly ? "I'm in" : 'Save'}
	{busy}
	onPick={choose}
/>
