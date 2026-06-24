<script lang="ts">
	import type { GeneratedDayPlan, OnboardingProfile } from '@pendi/types';
	import { cycleDonutModel } from '@pendi/engine';
	import CycleDonut from '@pendi/ui/cycle-donut';
	import { HeartPulse, ChevronRight } from '@lucide/svelte';
	import { health } from '$lib/health.svelte.js';

	// The daily-balance donut as a home widget — the single-day cycle (where the
	// 24h go) against the dashed research-ideal ring. A glance + a doorway: tapping
	// morphs (View Transition `wellbeing-donut`) into the detail view. The full
	// needs bars + recommendations live there; this stays light. Reality over
	// allotment: measured sleep/movement win over the plan.
	let {
		plan,
		profile,
		date,
		centerTitle = 'Today',
		centerSub = '',
		onOpen
	}: {
		plan: GeneratedDayPlan;
		profile: OnboardingProfile;
		date: string;
		centerTitle?: string;
		centerSub?: string;
		onOpen: () => void;
	} = $props();

	const measuredSleepMin = $derived(
		health.snapshot?.nights.find((n) => n.date === date)?.asleepMin ?? null
	);
	const measuredMovementMin = $derived(
		health.snapshot?.workoutHistory?.find((w) => w.date === date)?.minutes ?? null
	);
	const model = $derived.by(() => {
		if (!plan.balance) return null;
		try {
			return cycleDonutModel({
				balance: plan.balance,
				quota: plan.quota,
				profile,
				measuredSleepMin,
				measuredMovementMin
			});
		} catch {
			return null;
		}
	});
</script>

<button
	type="button"
	class="flex h-full flex-col rounded-xl border p-3 text-left transition-colors hover:border-primary/40 hover:bg-muted/30"
	style="view-transition-name: wellbeing-donut"
	onclick={onOpen}
>
	<span class="flex items-center gap-2.5">
		<span class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
			<HeartPulse class="size-4 text-primary" />
		</span>
		<span class="min-w-0 flex-1">
			<span class="block font-display text-base font-semibold tracking-tight">Wellbeing</span>
			<span class="block truncate text-xs text-muted-foreground">How today's hours sit</span>
		</span>
		<ChevronRight class="size-4 shrink-0 text-muted-foreground" />
	</span>
	{#if model}
		<CycleDonut
			segments={model.segments}
			ideal={model.ideal}
			lenses={model.lenses}
			{centerTitle}
			{centerSub}
			ariaLabel="How today's 24 hours are shaped — sleep, obligations, you-time, social, and upkeep; the dashed inner ring is the shape your targets describe"
			class="mx-auto mt-3 size-36"
		/>
	{:else}
		<p class="mt-3 text-sm text-muted-foreground">
			Your cycle picture appears once the day is planned.
		</p>
	{/if}
</button>
