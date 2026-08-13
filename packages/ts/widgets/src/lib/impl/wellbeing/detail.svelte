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
	import {
		focalProjectFor,
		isMeasurable,
		loggedMinOn,
		projectOfRow,
		shortDuration
	} from '../project/focal.js';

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

	// ── Projects, answered back — for ONE row, and only one ────────────────────
	// Projects feed this recommender and used to get nothing in return: the row
	// named the project in a sentence and stopped there. A project row now carries
	// the step it is actually about (the sub-goal beside the parent that gives it
	// its point) and what the person already put in.
	//
	// Exactly one row, though. `composeFulfillment` can emit up to three project
	// rows, score-ranked, each already carrying a "Plan & show" that places a
	// concrete block — and enriching all of them would build, in a surface people
	// open daily, the ranked portfolio with concrete plans that §4.3 measures as
	// WORSE than doing nothing ("planning helped at one goal, nothing at three;
	// the threshold is three") and §4.4 rules out as a standing scoreboard. The
	// remaining rows keep the plain sentence they have always had.
	//
	// Which one: the day's focal project — the same `focalProjectFor` answer the
	// project tile shows, so the two surfaces cannot disagree about which project
	// today is about. No focal project, no enrichment.
	const focal = $derived(
		focalProjectFor({
			projects: ctx.projects,
			plan: ctx.plan,
			profile: ctx.profile,
			date: ctx.date
		})
	);
	/** The one row allowed to carry detail: the first row about the focal project
	 *  (a project with two placed sessions yields two keep rows; only one of them
	 *  is enriched). */
	const enrichedRowId = $derived.by(() => {
		if (!focal) return null;
		for (const r of rows) {
			const hit = projectOfRow(r, ctx.projects);
			if (hit?.project.id === focal.project.id) return r.id;
		}
		return null;
	});

	// Behaviour, never outcomes: minutes THEY logged, and no completion
	// percentage, health grade or days-to-target, since self-monitoring of
	// outcomes measured β = −0.47 in app trials (§4.8). Nothing numeric at all
	// unless the person declared this project work-register (§4.1, §8.1).
	function projectExtra(r: FulfillmentRow): {
		stepTitle?: string;
		did?: string;
		ref?: { projectId: string; stepId?: string };
	} | null {
		if (r.id !== enrichedRowId) return null;
		const hit = projectOfRow(r, ctx.projects);
		if (!hit) return null;
		const min = isMeasurable(hit.project) ? loggedMinOn(hit.project, ctx.date) : 0;
		return {
			...(hit.step ? { stepTitle: hit.step.title } : {}),
			...(min > 0 ? { did: `You put in ${shortDuration(min)} on this already.` } : {}),
			ref: { projectId: hit.project.id, ...(hit.step ? { stepId: hit.step.id } : {}) }
		};
	}

	// "Show on timeline" / "Plan & show" close this detail and hand off to the app
	// (which owns the timeline + the schedule mutation).
	function focus(uid: string) {
		onClose?.();
		ctx.focusBlock?.(uid);
	}
	function openProject(ref: { projectId: string; stepId?: string }) {
		onClose?.();
		ctx.openProject?.(ref);
	}
	function plan(prefill: {
		title: string;
		kind: import('@pendi/types').TimeKind;
		activityType: import('@pendi/types').ActivityType;
	}) {
		onClose?.();
		ctx.requestPlanEvent?.(prefill);
	}
</script>

<div style="view-transition-name: wellbeing-donut">
	<!-- No `onClose` = this detail IS the page (no board behind it), so the way
	     back leads nowhere and isn't drawn. -->
	{#if onClose}
		{@const close = onClose}
		<div class="mb-3 flex items-center justify-between gap-2">
			<Button variant="ghost" size="sm" class="gap-1.5" onclick={close}>
				<ChevronLeft class="size-4" /> Overview
			</Button>
		</div>
	{/if}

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
