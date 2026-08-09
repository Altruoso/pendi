<script lang="ts">
	// One comparison, compact: the shared metric, everyone's last two weeks on one
	// small chart, and a way into the full view. It lives on the pages where the
	// relationship already lives — a friend's page, a circle's page — so a
	// comparison is found where you would look for it rather than in a list of
	// its own.
	//
	// Three states, and the card is only a LINK in the third: an offer waiting on
	// you carries its own buttons, and a link wrapping buttons is broken for both
	// the pointer and the keyboard.
	import { toast } from 'svelte-sonner';
	import type { TrackerComparison } from '@pendi/types';
	import { Button } from '@pendi/ui/button';
	import ComparisonChart from '@pendi/ui/comparison-chart';
	import { parseDate } from '@internationalized/date';
	import { comparisons } from '$lib/comparisons.svelte.js';
	import { isPendingFor, notInYet, seriesColors, viewerRow } from '$lib/comparison-view.js';
	import { localDateStr } from '$lib/local-date.js';
	import AvatarChip from '$lib/components/circles/avatar-chip.svelte';
	import BindTrackerModal from './bind-tracker-modal.svelte';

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

	const to = localDateStr();
	const from = $derived(
		parseDate(to)
			.subtract({ days: days - 1 })
			.toString()
	);

	const mine = $derived(viewerRow(comparison, currentUserId));
	const pending = $derived(isPendingFor(comparison, currentUserId));
	const unbound = $derived(!!mine && mine.status === 'accepted' && !mine.hasBound);
	const needsMe = $derived(pending || unbound);
	const waiting = $derived(notInYet(comparison).filter((m) => m.user.id !== currentUserId));

	// The chart only loads once the viewer is actually in — a pending offer has no
	// series to show, and asking for one would be a read of other people's days
	// before consenting to share any of your own.
	const res = $derived(needsMe ? undefined : comparisons.series(comparison.id, from, to));

	const colors = $derived(
		seriesColors(
			comparison.members.map((m) => m.user.id),
			currentUserId
		)
	);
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

	async function decline() {
		try {
			await comparisons.decline(comparison.id);
		} catch {
			toast.error("Couldn't respond just now.");
		}
	}
</script>

{#snippet head()}
	<div class="flex min-w-0 items-center gap-2">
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
			{#if pending}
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
			<!-- Same words as the requests inbox: a person meets this offer twice,
			     there and here, and it is one moment either way. -->
			<Button size="sm" onclick={() => (pickOpen = true)}>Pick a tracker</Button>
			{#if pending}
				<Button size="sm" variant="ghost" onclick={decline}>Not now</Button>
			{/if}
		</div>
	</div>
{:else}
	<a
		href={`/social/compare/${comparison.id}`}
		class="block space-y-2.5 rounded-xl border p-3 transition-colors hover:bg-muted/40"
	>
		{@render head()}
		{#if res === undefined}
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
		{#if waiting.length}
			<p class="text-xs text-muted-foreground">
				{waiting.length === 1 ? `${firstName(waiting[0].user.name)} is` : `${waiting.length} are`} not
				in yet.
			</p>
		{/if}
	</a>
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
