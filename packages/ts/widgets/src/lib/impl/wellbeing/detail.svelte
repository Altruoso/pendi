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
	import { ChevronLeft, ChevronRight, FolderKanban, Sparkles } from '@lucide/svelte';
	import type { WidgetDetailProps } from '../../types.js';
	import { loggedMinOn, projectOfRow, shortDuration } from '../project/focal.js';
	import { precisionFor } from '@pendi/types';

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

	// ── Projects, answered back ────────────────────────────────────────────────
	// Projects feed this recommender (an at-risk one earns a row) and used to get
	// nothing in return: the row named the project in a sentence and stopped
	// there. Each project row now carries the step it is actually about — the
	// sub-goal beside the parent that gives it its point — and what the person
	// already put in today. Behaviour, never outcomes: minutes THEY logged, and no
	// completion percentage, health grade or days-to-target, since self-monitoring
	// of outcomes measured β = −0.47 in app trials (docs/WELLBEING_EVIDENCE.md
	// §4.8). Nothing at all on a leisure-register project (§4.1).
	function projectExtra(r: FulfillmentRow): {
		stepTitle?: string;
		did?: string;
		ref?: { projectId: string; stepId?: string };
	} | null {
		const hit = projectOfRow(r, ctx.projects);
		if (!hit) return null;
		const measurable = precisionFor(hit.project.nature) !== 'window';
		const min = measurable ? loggedMinOn(hit.project, ctx.date) : 0;
		return {
			...(hit.step ? { stepTitle: hit.step.title } : {}),
			...(min > 0 ? { did: `You put in ${shortDuration(min)} on this already.` } : {}),
			ref: { projectId: hit.project.id, ...(hit.step ? { stepId: hit.step.id } : {}) }
		};
	}

	// "Show on timeline" / "Plan & show" close this detail and hand off to the app
	// (which owns the timeline + the schedule mutation).
	function focus(uid: string) {
		onClose();
		ctx.focusBlock?.(uid);
	}
	function openProject(ref: { projectId: string; stepId?: string }) {
		onClose();
		ctx.openProject?.(ref);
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
					{@const extra = projectExtra(r)}
					<li class="flex items-center gap-2.5 rounded-lg border border-dashed px-3 py-2">
						<span class="min-w-0 flex-1">
							<span class="block text-sm text-muted-foreground">{r.reason}</span>
							{#if extra?.stepTitle}
								<span class="mt-0.5 flex items-center gap-1.5 text-xs text-foreground">
									<FolderKanban class="size-3 shrink-0 text-primary" />
									<span class="min-w-0 truncate">Next: {extra.stepTitle}</span>
								</span>
							{/if}
							{#if extra?.did}
								<span class="block text-xs text-muted-foreground">{extra.did}</span>
							{/if}
							{#if extra?.ref && ctx.openProject}
								<button
									type="button"
									class="mt-0.5 text-xs font-medium text-primary hover:underline"
									onclick={() => openProject(extra.ref!)}
								>
									Open the project
								</button>
							{/if}
						</span>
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
