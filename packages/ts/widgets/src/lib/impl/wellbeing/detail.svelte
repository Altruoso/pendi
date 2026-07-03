<script lang="ts">
	// The Wellbeing donut, up close — the wellbeing widget's detail PAGE. The host
	// routes to it (in place of the board), morphing from the tile via the shared
	// `wellbeing-donut` View Transition name. Shows how the cycle's hours sit against
	// the dashed research-ideal (CycleSummary, full), then "ways to reach the ideal" —
	// the keyless composeFulfillment recommender. Keep rows point at an already-placed
	// block ("Show on timeline" → ctx.focusBlock); reach rows place a reversible block
	// then focus it ("Plan & show" → ctx.requestPlanEvent). All app interaction is via
	// capabilities on `ctx`; the package never reaches app internals.
	import { onMount } from 'svelte';
	import type { Rhythm } from '@pendi/types';
	import { composeFulfillment, cycleDonutModel, type FulfillmentRow } from '@pendi/engine';
	import CycleSummary from '@pendi/ui/cycle-summary';
	import { Button } from '@pendi/ui/button';
	import { ChevronLeft, ChevronRight, Sparkles } from '@lucide/svelte';
	import type { WidgetDetailProps } from '../../types.js';

	let { ctx, onClose }: WidgetDetailProps = $props();

	const todayStr = new Date().toISOString().slice(0, 10);
	const centerTitle = $derived(
		ctx.isToday ? 'Today' : ctx.date < todayStr ? 'That day' : 'Planned'
	);

	let rhythms = $state<Rhythm[]>([]);
	onMount(async () => {
		if (!ctx.rhythmNudge || !ctx.getRhythms) return;
		try {
			rhythms = await ctx.getRhythms();
		} catch {
			/* no rhythms → no rhythm rows */
		}
	});

	const model = $derived.by(() => {
		if (!ctx.plan?.balance || !ctx.profile) return null;
		try {
			return cycleDonutModel({
				balance: ctx.plan.balance,
				quota: ctx.plan.quota,
				profile: ctx.profile,
				measuredSleepMin: ctx.measuredSleepMin,
				measuredMovementMin: ctx.measuredMovementMin
			});
		} catch {
			return null;
		}
	});
	const rows = $derived.by((): FulfillmentRow[] => {
		if (!ctx.plan || !ctx.profile) return [];
		try {
			return composeFulfillment({
				plan: ctx.plan,
				profile: ctx.profile,
				date: ctx.date,
				rhythms: ctx.rhythmNudge ? rhythms : [],
				projects: ctx.projects?.list,
				projectSteps: ctx.projects?.steps,
				weather: ctx.plan.weather
			});
		} catch {
			return [];
		}
	});

	// "Show on timeline" / "Plan & show" close this detail and hand off to the app
	// (which owns the timeline + the schedule mutation).
	function focus(uid: string) {
		onClose();
		ctx.focusBlock?.(uid);
	}
	function plan(prefill: {
		title: string;
		kind: import('@pendi/types').TimeKind;
		activityType: import('@pendi/types').ActivityType;
	}) {
		onClose();
		ctx.requestPlanEvent?.(prefill);
	}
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
				ariaLabel="How today's hours sit against your targets — the dashed inner ring is the ideal"
			/>
			<p class="mt-3 border-t pt-3 text-xs leading-relaxed text-muted-foreground">
				The ring shares each minute once (where the hours live); the bars let one minute feed
				several needs at once. The dashed inner ring is the shape your targets describe — the
				suggestions below help close the gap.
			</p>
		{:else if ctx.planLoading}
			<div class="flex min-h-[30vh] items-center justify-center">
				<div class="size-28 animate-pulse rounded-full bg-muted/60"></div>
			</div>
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
								onclick={() => focus(r.blockUid!)}
							>
								Show on timeline <ChevronRight class="size-3.5" />
							</button>
						{:else if r.prefill}
							<button
								type="button"
								class="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-primary hover:underline"
								onclick={() => plan(r.prefill!)}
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
