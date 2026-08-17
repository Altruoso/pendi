<script lang="ts">
	// One comparison, compact: the shared metric and, in the space of a few rows,
	// either where everyone is TODAY or the shape of the last couple of weeks. It
	// lives on the pages where the relationship already lives — a friend's page, a
	// circle's page — so a comparison is found where you would look for it rather
	// than in a list of its own.
	//
	// **Today is the default here**, because the question you have while looking at
	// a friend's page is how today is going, and because the full view is one tap
	// away for the trend. The two views are a control rather than a stack: a card
	// has room for one of them well, and half of each badly.
	//
	// Two states. An offer waiting on you carries its own buttons and no link at
	// all; once you are in, the HEADER is the link and the body is not — because
	// the body holds controls now (the view switch, the chart's own legend
	// toggles, and a watcher's offer to put a tracker in), and an anchor wrapped
	// around a button is broken for the pointer and the keyboard alike.
	//
	// A WATCHER can start sharing from right here, without opening the full view
	// first. That is the whole reason the control is duplicated: the card is where
	// most people meet a comparison, and burying the one generous move it has one
	// tap deeper made it look like it did not exist. It is an OFFER — a watcher
	// who never takes it is in this exactly as much as anybody else, so it brings
	// no badge, no count, and no sentence about anything being unfinished.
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
		/**
		 * Window the card's chart covers.
		 *
		 * Defaulted to the SAME fortnight the Today rows read, and named rather
		 * than spelled `14`, because the two views cost one response only while
		 * they agree: the store keys `series` by `id|from|to`, so an identical
		 * window is an identical key and the second view is a cache hit. Passing
		 * anything else here splits that key — nothing breaks and the chart is
		 * still right, but the card fetches twice for one comparison. A literal
		 * would let the two drift apart silently the next time either moves; the
		 * shared constant cannot.
		 */
		days?: number;
	} = $props();

	/** How many people the compact Today list draws before it stops and says how
	 *  many more are inside. A card is a glance; the full view is the list. */
	const TODAY_ROWS = 4;

	const to = localDateStr();
	const from = $derived(
		parseDate(to)
			.subtract({ days: days - 1 })
			.toString()
	);

	/** Which of the two views the card is showing. Only ever 'today' or 'back' —
	 *  the control below hands back '' when the lit chip is tapped again, and an
	 *  empty value here matches no branch, so the body would fall through to the
	 *  chart's loading skeleton and animate forever with nothing in flight. */
	let view = $state('today');

	const mine = $derived(viewerRow(comparison, currentUserId));
	const pending = $derived(isPendingFor(comparison, currentUserId));
	// `!hasBound` alone would be true for a WATCHER forever — they bound nothing
	// because there was never anything for them to bind — and would sit a "pick a
	// tracker" prompt in front of someone who asked for none.
	const unbound = $derived(needsATracker(comparison, currentUserId));
	const needsMe = $derived(pending || unbound);
	/** In, and reading without contributing — the one state binding a tracker is
	 *  an upgrade from, and the only one the offer below renders for. A
	 *  participant who has not bound one yet is mid-join instead, and is handled
	 *  by `needsMe` above. */
	const watchingOnly = $derived(isWatchingOnly(comparison, currentUserId));
	/** What the pending offer actually offered. Read before the surface renders,
	 *  because a watcher's answer has no tracker in it at all. */
	const asWatcher = $derived(pending && invitedAs(comparison, currentUserId) === 'watcher');
	const waiting = $derived(notInYet(comparison).filter((m) => m.user.id !== currentUserId));

	// The chart only loads once the viewer is actually in — a pending offer has no
	// series to show, and asking for one would be a read of other people's days
	// before consenting to share any of your own. Today is the same read, so it is
	// gated by the same condition.
	const res = $derived(
		needsMe || view !== 'back' ? undefined : comparisons.series(comparison.id, from, to)
	);

	/** The read is OVER and there is nothing to draw — a failure, as opposed to
	 *  one still in flight, which `res` alone cannot tell apart because both are
	 *  `undefined`. `null` is deliberately not this: it is the settled "no
	 *  comparison backend in this mode", which draws nothing at all. */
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

	// `unit` and `goal` are this member's own completion criterion, resolved
	// server-side and passed through untouched — the chart needs both to draw a
	// fraction-mode axis where 8 of 12 cups sits at the height 3 of 8 litres does.
	// The same map as the full view's, field for field: a card and a page showing
	// one person's line differently is two answers to one question.
	//
	// The RETURN TYPE is annotated, and it has to be on the callback rather than on
	// `chartSeries`. Left inferred, this object is only structurally assignable to
	// the prop, so a field the chart renamed, dropped or re-typed would be silently
	// discarded here with nothing at all to see — fraction mode would simply stop
	// engaging and every line would quietly fall back to raw values. Annotating the
	// variable does NOT close that: `$derived` infers its own generic first, which
	// costs the literal the freshness excess-property checking needs. Annotating the
	// callback's return keeps the literal fresh against `ComparisonChartSeries`, so
	// a rename on the chart side becomes a compiler error here instead of a chart
	// that quietly stops normalising.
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

	/** Binding is one act with three moments, and the wire has two calls for them:
	 *  answering an offer, swapping the tracker already in, and — for a watcher —
	 *  putting one in for the first time, which makes them a participant from that
	 *  instant with no promotion step. The last two are the same `bind`. */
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

	/** Accepting an invitation to WATCH. No tracker, because there is nothing of
	 *  yours in this one — the yes is the whole of it. */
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

<!-- Links to the dynamic /social/compare/[comparisonId] route — this route-less
     package can't type-resolve route params, so opt out of the resolve() rule. -->
<!-- eslint-disable svelte/no-navigation-without-resolve -->
{#if needsMe}
	<div class="space-y-2.5 rounded-xl border p-3">
		{@render head()}
		<p class="text-xs text-muted-foreground">
			{#if asWatcher}
				<!-- One-way, and said plainly: a watcher's whole consent is agreeing to
				     receive somebody's days, so the offer has to name what they get and
				     what they give. Nothing here reads as a lesser way to be in it. -->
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
				<!-- Same words as the requests inbox: a person meets this offer twice,
				     there and here, and it is one moment either way. -->
				<Button size="sm" onclick={() => (pickOpen = true)}>Pick a tracker</Button>
			{/if}
			{#if pending}
				<Button size="sm" variant="ghost" onclick={decline}>Not now</Button>
			{/if}
		</div>
	</div>
{:else}
	<div class="space-y-2.5 rounded-xl border p-3">
		<!-- The HEADER is the link, and the body is not. The body now holds two
		     controls of its own — the view switch, and the chart's legend, whose
		     toggles are real buttons — and an anchor wrapped around either is broken
		     for the pointer and the keyboard alike: a click on "hide Sam's line"
		     bubbles to the link and navigates away instead. Kept as one link, so
		     nothing announces the same destination twice. -->
		<a
			href={`/social/compare/${comparison.id}`}
			class="-m-1 flex min-h-9 items-center rounded-lg p-1 transition-colors hover:bg-muted/40"
		>
			{@render head()}
		</a>
		<SegmentedControl
			bind:value={view}
			onValueChange={(v) => {
				// Deselecting is allowed by the control and means nothing here: there
				// is no third view, so an empty value falls back to the default rather
				// than leaving the row unlit and the body matching no branch at all.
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
			<!-- Ordered ahead of the skeleton on purpose: both states read
			     `undefined` off `res`, and the skeleton is only honest while
			     something is still on its way. Same notice and same sentence as the
			     full view's — a person meets this failure on a card and again on the
			     page, and it is one thing either way. -->
			<SeriesTrouble comparisonId={comparison.id} what={`the last ${days} days`} />
		{:else if res === undefined}
			<div class="h-16 animate-pulse rounded-lg bg-muted"></div>
		{/if}
		{#if view === 'back' && waiting.length}
			<!-- Only under the chart: the Today list already gives everyone not in
			     yet a row of their own, and saying it twice turns a neutral fact
			     into a nudge about people who owe nobody an answer. -->
			<p class="text-xs text-muted-foreground">
				{waiting.length === 1 ? `${firstName(waiting[0].user.name)} is` : `${waiting.length} are`} not
				in yet.
			</p>
		{/if}
		{#if watchingOnly}
			<!-- The one direction that moves, offered where the comparison actually
			     lives. Deliberately OUTSIDE both branches above and not attached to
			     the viewer's Today row: the compact list is capped at TODAY_ROWS, so a
			     row-bound control would simply vanish for anyone far enough down the
			     member order, and it would disappear again the moment the card is
			     switched to Looking back. And outside the header anchor, which
			     navigates — a button inside it never gets to act.
			     There is deliberately no control for the reverse: everybody else
			     agreed to an arrangement with a known set of people contributing, and
			     quietly stopping while carrying on reading changes that for all of
			     them. Stepping out is the honest exit, and it lives in the full view
			     next to everything else that ends something. -->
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

<!-- One modal for all three moments. Word for word the same as the full view's
     two — a person meets this act on a card and again on the page, and it has to
     be one act either way, not two that almost agree.
     What binding SHARES is not said here: the picker says it, once, under the
     list, for every door into contributing. These describe the MOMENT, and the
     description that used to say "only this tracker's daily numbers are shared"
     stopped being true when a tracker's unit and target started travelling with
     them — a sentence four surfaces repeat is a sentence that goes stale in
     three of them. -->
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
