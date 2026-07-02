<script lang="ts">
	/**
	 * The timeline view of a project: one calm bar per step from its planned
	 * start to its planned finish (the engine's capacity fill), colored by
	 * assignee so everyone can see who is doing what; markers for today, the
	 * due date, the projected landing, and the pooled buffer (docs/PROJECTS.md
	 * — the buffer is visible, per-step slack is only a faint extension).
	 * Pure presentational: no api calls, plain divs on a % scale.
	 */
	import type { ProjectMember, ProjectSchedule, ProjectStep } from '@pendi/types';
	import { addDays } from '@pendi/engine';
	import { memberColor, memberColorMuted } from './member-colors.js';

	let {
		steps,
		schedule,
		members = [],
		targetDate = null,
		refDate = new Date().toISOString().slice(0, 10)
	}: {
		steps: ProjectStep[];
		schedule: ProjectSchedule;
		members?: ProjectMember[];
		targetDate?: string | null;
		refDate?: string;
	} = $props();

	const planFor = $derived(new Map(schedule.steps.map((p) => [p.stepId, p])));
	const memberOf = (userId?: string) => members.find((m) => m.user.id === userId);

	const dayMs = 86_400_000;
	const msOf = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
	const daysBetween = (a: string, b: string) => Math.round((msOf(b) - msOf(a)) / dayMs);

	// Domain: everything visible, padded a day each side.
	const domain = $derived.by(() => {
		const dates: string[] = [refDate];
		for (const p of schedule.steps) {
			if (p.plannedStart) dates.push(p.plannedStart);
			if (p.plannedFinish) dates.push(p.plannedFinish);
		}
		if (targetDate) dates.push(targetDate);
		if (schedule.projectedFinish) dates.push(schedule.projectedFinish);
		if (schedule.finishP85) dates.push(schedule.finishP85);
		dates.sort();
		const min = addDays(dates[0], -1);
		const max = addDays(dates[dates.length - 1], 2);
		return { min, span: Math.max(daysBetween(min, max), 7) };
	});
	const pct = (iso: string) =>
		Math.min(100, Math.max(0, (daysBetween(domain.min, iso) / domain.span) * 100));
	const widthPct = (from: string, to: string) =>
		Math.max((Math.max(daysBetween(from, to), 0) + 1) / domain.span, 0.01) * 100;

	const fmt = (iso: string) => `${iso.slice(5, 7)}/${iso.slice(8, 10)}`;
	const bufferEnd = $derived(
		schedule.projectedFinish && schedule.bufferDays > 0
			? addDays(schedule.projectedFinish, Math.round(schedule.bufferDays))
			: null
	);
</script>

<div class="overflow-x-auto">
	<div class="relative" style="min-width: max(100%, {domain.span * 14}px)">
		<!-- Full-height markers behind the rows. -->
		<div class="pointer-events-none absolute inset-0" aria-hidden="true">
			{#if bufferEnd && schedule.projectedFinish}
				<div
					class="absolute inset-y-0 bg-muted/50"
					style="left:{pct(schedule.projectedFinish)}%; width:{widthPct(
						schedule.projectedFinish,
						bufferEnd
					)}%"
					title="The pooled buffer"
				></div>
			{/if}
			<div
				class="absolute inset-y-0 border-l border-dashed border-foreground/30"
				style="left:{pct(refDate)}%"
			></div>
			{#if targetDate}
				<div
					class="absolute inset-y-0 border-l border-muted-foreground/50"
					style="left:{pct(targetDate)}%"
				></div>
			{/if}
			{#if schedule.projectedFinish}
				<div
					class="absolute inset-y-0 border-l border-primary/50"
					style="left:{pct(schedule.projectedFinish)}%"
				></div>
			{/if}
		</div>

		<!-- Header labels for the markers. -->
		<div class="relative h-5 text-[10px] text-muted-foreground">
			<span class="absolute -translate-x-1/2" style="left:{pct(refDate)}%">today</span>
			{#if targetDate}
				<span class="absolute -translate-x-1/2" style="left:{pct(targetDate)}%">
					due {fmt(targetDate)}
				</span>
			{/if}
			{#if schedule.projectedFinish && (!targetDate || Math.abs(pct(schedule.projectedFinish) - pct(targetDate)) > 8)}
				<span
					class="absolute -translate-x-1/2 text-primary"
					style="left:{pct(schedule.projectedFinish)}%"
				>
					lands ≈ {fmt(schedule.projectedFinish)}
				</span>
			{/if}
		</div>

		<div class="grid gap-y-1" style="grid-template-columns: minmax(6.5rem, 11rem) 1fr">
			{#each steps as s (s.id)}
				{@const plan = planFor.get(s.id)}
				{@const done = s.status === 'done'}
				{@const owner = memberOf(s.assignee)}
				{@const hue = owner ? owner.user.id : null}
				<span
					class="sticky left-0 z-10 truncate bg-background py-1 pr-3 text-xs {done
						? 'text-muted-foreground line-through'
						: ''}"
					title={s.title}
				>
					{s.title}
					{#if !done && plan?.blocked}
						<span class="ml-1 rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground"
							>waits</span
						>
					{/if}
				</span>
				<div class="relative h-7">
					{#if done}
						<div
							class="absolute top-1/2 h-1 w-2 -translate-y-1/2 rounded-full bg-muted-foreground/40"
							style="left:{plan?.plannedFinish ? pct(plan.plannedFinish) : pct(refDate)}%"
							aria-label="{s.title}, done"
						></div>
					{:else if plan?.plannedStart && plan?.plannedFinish}
						<div
							class="absolute inset-y-1 rounded-md {plan.critical
								? 'border-l-2'
								: 'border'} {plan.blocked ? 'opacity-50' : ''}"
							style="left:{pct(plan.plannedStart)}%; width:{widthPct(
								plan.plannedStart,
								plan.plannedFinish
							)}%; background:{hue ? memberColorMuted(hue) : 'var(--color-primary)'}{hue
								? ''
								: '40'}; border-color:{hue
								? memberColor(hue)
								: 'var(--color-primary)'}; {plan.blocked
								? 'background-image: repeating-linear-gradient(45deg, transparent, transparent 4px, color-mix(in oklch, var(--color-muted-foreground) 25%, transparent) 4px, color-mix(in oklch, var(--color-muted-foreground) 25%, transparent) 6px);'
								: ''}"
							title={plan.critical ? 'No slack. A slip here moves the finish.' : undefined}
							aria-label="{s.title}, {fmt(plan.plannedStart)} to {fmt(plan.plannedFinish)}{owner
								? `, with ${owner.user.name}`
								: ''}"
						></div>
						{#if (plan.slackDays ?? 0) >= 1 && plan.plannedFinish}
							<div
								class="absolute inset-y-2.5 rounded-r-md border border-l-0 border-dashed border-muted-foreground/30"
								style="left:{pct(addDays(plan.plannedFinish, 1))}%; width:{(Math.round(
									plan.slackDays ?? 0
								) /
									domain.span) *
									100}%"
								title="About {Math.round(plan.slackDays ?? 0)} days of slack"
							></div>
						{/if}
					{:else}
						<span class="absolute top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground">
							not scheduled yet
						</span>
					{/if}
				</div>
			{/each}
		</div>

		{#if members.length > 1}
			<div class="mt-3 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
				{#each members as m (m.user.id)}
					<span class="flex items-center gap-1.5">
						<span class="size-2.5 rounded-full" style="background:{memberColor(m.user.id)}"></span>
						{m.user.name}
					</span>
				{/each}
			</div>
		{/if}
	</div>
</div>
