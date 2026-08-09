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
	// the body holds controls now (the view switch, and the chart's own legend
	// toggles), and an anchor wrapped around a button is broken for the pointer
	// and the keyboard alike.
	import { toast } from 'svelte-sonner';
	import type { TrackerComparison } from '@pendi/types';
	import { Button } from '@pendi/ui/button';
	import ComparisonChart from '@pendi/ui/comparison-chart';
	import SegmentedControl from '@pendi/ui/segmented-control';
	import { parseDate } from '@internationalized/date';
	import { comparisons } from '$lib/comparisons.svelte.js';
	import {
		invitedAs,
		isPendingFor,
		needsATracker,
		notInYet,
		seriesColors,
		viewerRow
	} from '$lib/comparison-view.js';
	import { localDateStr } from '$lib/local-date.js';
	import AvatarChip from '$lib/components/circles/avatar-chip.svelte';
	import BindTrackerModal from './bind-tracker-modal.svelte';
	import ComparisonToday from './comparison-today.svelte';
	import { memberAvatars } from './member-avatars.svelte.js';

	let {
		comparison,
		currentUserId,
		days = 14
	}: {
		comparison: TrackerComparison;
		currentUserId: string;
		/** Window the card's chart covers. */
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

	const chartSeries = $derived(
		(res?.series ?? []).map((s) => ({
			userId: s.userId,
			label: nameOf(s.userId),
			color: colors[s.userId],
			avatarUrl: avatars[s.userId] ?? null,
			counts: s.counts,
			typical: s.typical,
			total: s.total,
			aboveAxis: s.aboveAxis
		}))
	);

	let pickOpen = $state(false);
	let busy = $state(false);

	async function choose(trackerId: string) {
		busy = true;
		try {
			if (pending) {
				await comparisons.accept(comparison.id, { trackerId });
				toast.success("You're in 🧡");
			} else {
				await comparisons.bind(comparison.id, { trackerId });
				toast.success('Tracker set.');
			}
			pickOpen = false;
		} catch {
			toast.error("Couldn't save that just now.");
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
		} catch {
			toast.error("Couldn't respond just now.");
		} finally {
			busy = false;
		}
	}

	async function decline() {
		try {
			await comparisons.decline(comparison.id);
		} catch {
			toast.error("Couldn't respond just now.");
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
				An invitation to watch this together. Pick one of your trackers and you're in.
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
		{:else if res === undefined}
			<div class="h-16 animate-pulse rounded-lg bg-muted"></div>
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
	</div>
{/if}

<BindTrackerModal
	bind:open={pickOpen}
	title={pending ? `Join “${comparison.name}”` : `Your tracker for “${comparison.name}”`}
	description="Only this tracker's daily numbers are shared. You can change it later, or step out any time."
	initialTrackerId={mine?.trackerId}
	confirmLabel={pending ? "I'm in" : 'Save'}
	{busy}
	onPick={choose}
/>
