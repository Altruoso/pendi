<script lang="ts">
	import { toast } from 'svelte-sonner';
	import { formatCalendarDate } from '@pendi/types';
	import type { OnboardingProfile, Pursuit, RecurringBlock } from '@pendi/types';
	import { composeFinishPush, PURSUIT_TUNING, type FinishPushComposition } from '@pendi/engine';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import { Button } from '@pendi/ui/button';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { withSearch } from '$lib/resolve.js';
	import { api } from '$lib/api.js';
	import { bumpPlanSignal } from '$lib/plan-signal.svelte.js';

	// Book a finish push: preview is computed locally with the SAME pure engine
	// function the server runs — what you see is what gets booked. A temporary
	// schedule layer; everything returns to normal after the end date
	// (shielding the booked slot is the point — Gollwitzer & Sheeran 2006).
	let {
		open = $bindable(false),
		pursuit,
		profile,
		onBooked
	}: {
		open?: boolean;
		pursuit: Pursuit;
		profile: OnboardingProfile;
		onBooked: () => void;
	} = $props();

	const LENGTHS = [3, 5, 7, 10, 14] as const;
	let days = $state<number>(7);
	let booking = $state(false);
	let blocks = $state<RecurringBlock[] | null>(null);

	const today = (): string => new Date().toISOString().slice(0, 10);
	const addDays = (iso: string, n: number): string =>
		new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

	const from = $derived(today());
	const to = $derived(addDays(from, days - 1));

	// Spelled dates everywhere a human reads one — "Fri, Aug 8", never raw ISO
	// (do-the-math, issue #157; same style as the sibling goal dialogs).
	const spell = (iso: string): string =>
		formatCalendarDate(iso, { weekday: 'short', month: 'short', day: 'numeric' });
	const toLabel = $derived(spell(to));

	// Fetch the standing schedule once per open — the preview composes over it.
	$effect(() => {
		if (!open) return;
		blocks = null;
		void api
			.getSchedule(from)
			.then((v) => (blocks = v.blocks))
			.catch(() => (blocks = []));
	});

	const preview = $derived.by((): FinishPushComposition | null => {
		if (!open || blocks == null) return null;
		try {
			return composeFinishPush(blocks, profile, pursuit, { from, to });
		} catch {
			return null;
		}
	});

	const pausedTitles = $derived(
		preview && blocks
			? preview.pausedUids.map((uid) => blocks!.find((b) => b.uid === uid)?.title ?? uid)
			: []
	);

	async function book() {
		if (booking) return;
		booking = true;
		try {
			const res = await api.planFinishPush(pursuit.id, { from, to });
			open = false;
			bumpPlanSignal();
			onBooked();
			toast.success(
				`Booked ~${res.perDayMin} min/day for "${pursuit.title}" through ${toLabel} — then everything returns.`
			);
		} catch (err) {
			toast.error(
				(err as Error).message.replace(/^Pendi API \d+ [^:]*:?\s*/, '') || "Couldn't book the push."
			);
		} finally {
			booking = false;
		}
	}
</script>

<ResponsiveModal
	bind:open
	title={`Finish push: ${pursuit.title}`}
	description="Evening time gets reserved for the ending — a temporary layer over your schedule."
	contentClass="sm:max-w-md"
>
	<div class="space-y-3">
		<div class="flex items-center gap-1.5">
			{#each LENGTHS as n (n)}
				<button
					type="button"
					class={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${days === n ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted'}`}
					aria-pressed={days === n}
					onclick={() => (days = n)}
				>
					{n} days
				</button>
			{/each}
		</div>

		{#if blocks == null}
			<div class="h-16 animate-pulse rounded-lg bg-muted"></div>
		{:else if preview && preview.days.length > 0}
			<div class="space-y-1.5 rounded-xl border p-3 text-sm">
				<p>
					<span class="font-medium">~{preview.perDayMin} min a day</span>
					<span class="text-muted-foreground"> · {spell(from)} → {toLabel}</span>
				</p>
				{#if pausedTitles.length}
					<p class="text-xs text-muted-foreground">
						Stepping aside until then: {pausedTitles.join(', ')}; they return on their own.
					</p>
				{:else}
					<p class="text-xs text-muted-foreground">Nothing needs to move; the evenings fit it.</p>
				{/if}
				{#if preview.days.length < days}
					<p class="text-xs text-muted-foreground">
						{days - preview.days.length}
						{days - preview.days.length === 1 ? 'day is' : 'days are'} too full to book; honest gaps beat
						fantasy ones.
					</p>
				{/if}
			</div>
		{:else}
			<p class="rounded-xl border border-dashed p-3 text-xs text-muted-foreground">
				That stretch is too full for a push
				{PURSUIT_TUNING.pushDailyMinMin}+ min a day; try fewer days, or ask Pendi to make room.
			</p>
		{/if}

		<div class="flex items-center justify-between gap-2">
			<!-- Same-route hop to the Pendi sub-tab: close the sheet first, or the
			     modal overlay lingers over the chat it just navigated to. -->
			<Button
				variant="ghost"
				size="sm"
				onclick={() => {
					open = false;
					void goto(
						withSearch(
							resolve('/life'),
							`?draft=${encodeURIComponent(`Plan a finish push for "${pursuit.title}": what would you move?`)}`
						)
					);
				}}
			>
				Or ask Pendi to plan it
			</Button>
			<div class="flex gap-2">
				<Button variant="ghost" onclick={() => (open = false)}>Cancel</Button>
				<Button disabled={booking || !preview || preview.days.length === 0} onclick={book}>
					{booking
						? 'Booking…'
						: preview && preview.days.length > 0
							? `Book ~${preview.perDayMin} min/day through ${toLabel}`
							: 'Book it'}
				</Button>
			</div>
		</div>

		<!-- The risk-reversal line lives where it can do its job: at the moment of
		     commitment, not buried in the header copy. -->
		<p class="text-right text-xs text-muted-foreground">
			Temporary — lifts by itself on {toLabel}; nothing stays changed.
		</p>
	</div>
</ResponsiveModal>
