<script lang="ts">
	import { onMount } from 'svelte';
	import type {
		ActivityType,
		GeneratedDayPlan,
		OnboardingProfile,
		Rhythm,
		TimeKind
	} from '@pendi/types';
	import { composeFulfillment, cycleDonutModel, type FulfillmentRow } from '@pendi/engine';
	import CycleSummary from '@pendi/ui/cycle-summary';
	import { Button } from '@pendi/ui/button';
	import { ChevronLeft, ChevronRight, Sparkles } from '@lucide/svelte';
	import { api } from '$lib/api.js';
	import { prefs } from '$lib/prefs.svelte.js';
	import { health } from '$lib/health.svelte.js';

	// The Wellbeing donut, up close: how today's hours sit against the dashed
	// research-ideal (CycleSummary, full), then "ways to reach the ideal" — the
	// keyless composeFulfillment recommender (the same one Make room uses). Keep
	// rows point at an already-placed block ("Show on timeline"); reach rows place
	// a reversible block then focus it ("Plan & show"). Morphs out of the widget
	// via the shared `wellbeing-donut` View Transition name.
	let {
		plan,
		profile,
		date,
		centerTitle = 'Today',
		centerSub = '',
		onFocusBlock,
		onPlanAndFocus,
		onClose
	}: {
		plan: GeneratedDayPlan;
		profile: OnboardingProfile;
		date: string;
		centerTitle?: string;
		centerSub?: string;
		onFocusBlock: (uid: string) => void;
		onPlanAndFocus: (p: { title: string; kind: TimeKind; activityType: ActivityType }) => void;
		onClose: () => void;
	} = $props();

	let rhythms = $state<Rhythm[]>([]);
	onMount(async () => {
		if (!prefs.current.rhythmNudge) return;
		try {
			rhythms = await api.getRhythms();
		} catch {
			/* no rhythms → no rhythm rows */
		}
	});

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
	const rows = $derived.by((): FulfillmentRow[] => {
		try {
			return composeFulfillment({
				plan,
				profile,
				date,
				rhythms: prefs.current.rhythmNudge ? rhythms : [],
				weather: plan.weather
			});
		} catch {
			return [];
		}
	});
</script>

<div style="view-transition-name: wellbeing-donut">
	<div class="mb-3 flex items-center justify-between gap-2">
		<Button variant="ghost" size="sm" class="gap-1.5" onclick={onClose}>
			<ChevronLeft class="size-4" /> Overview
		</Button>
	</div>

	<div class="rounded-xl border p-4">
		{#if model}
			<CycleSummary
				{model}
				variant="full"
				size="lg"
				{centerTitle}
				{centerSub}
				ariaLabel="How today's hours sit against your targets — the dashed inner ring is the ideal"
			/>
			<p class="mt-3 border-t pt-3 text-xs leading-relaxed text-muted-foreground">
				The ring shares each minute once (where the hours live); the bars let one minute feed
				several needs at once. The dashed inner ring is the shape your targets describe — the
				suggestions below help close the gap.
			</p>
		{:else}
			<p class="text-sm text-muted-foreground">
				Your cycle picture appears once the day is planned.
			</p>
		{/if}
	</div>

	{#if rows.length}
		<div class="mt-4 space-y-2.5 rounded-xl border p-3">
			<div class="flex items-center gap-2">
				<Sparkles class="size-4 text-primary" />
				<h3 class="font-display text-base font-semibold tracking-tight">Ways to reach the ideal</h3>
			</div>
			<ul class="space-y-1.5">
				{#each rows as r (r.id)}
					<li class="flex items-center gap-2.5 rounded-lg border border-dashed px-3 py-2">
						<span class="min-w-0 flex-1 text-sm text-muted-foreground">{r.reason}</span>
						{#if r.kind === 'keep' && r.blockUid}
							<button
								type="button"
								class="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-primary hover:underline"
								onclick={() => onFocusBlock(r.blockUid!)}
							>
								Show on timeline <ChevronRight class="size-3.5" />
							</button>
						{:else if r.prefill}
							<button
								type="button"
								class="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-primary hover:underline"
								onclick={() => onPlanAndFocus(r.prefill!)}
							>
								Plan &amp; show <ChevronRight class="size-3.5" />
							</button>
						{/if}
					</li>
				{/each}
			</ul>
		</div>
	{:else}
		<p class="mt-4 rounded-xl border border-dashed p-4 text-center text-sm text-muted-foreground">
			Your day already sits close to the ideal — nothing to add right now.
		</p>
	{/if}
</div>
