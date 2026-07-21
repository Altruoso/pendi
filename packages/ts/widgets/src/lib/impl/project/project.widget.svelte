<script lang="ts">
	// "Project time" — the day's ONE project, at today's layer.
	//
	// It shows: the project (the parent, always visible next to its sub-goal), the
	// step today is for, where in the day that session lives, and what the person
	// has actually put in. That is the whole surface. It never shows a second
	// project, a count of active projects, a completion percentage, a health grade,
	// or a countdown to a target date — see focal.ts for the studies behind each of
	// those omissions (docs/WELLBEING_EVIDENCE.md §4.1, §4.3, §4.4, §4.5, §4.8).
	//
	// Register-aware, like every time-bearing surface: a passion project's session
	// gets a window and no tally, an obligation's gets its clock (§4.2, §4.1).
	//
	// Sizes: `shapeOf(size)` picks the structure, the MEASURED box fills it — micro
	// is a doorway, strip is one row, and rail/card/rich stack and grow (the queue
	// behind the step only appears where there is real height for it).
	import type { WidgetProps } from '../../types.js';
	import { shapeOf } from '../../sizes.js';
	import { roughReader, spanOfBlock, ROUGH_HINT } from '../../rough.js';
	import { ChevronRight, FolderKanban, Hourglass, PauseCircle } from '@lucide/svelte';
	import { focalProjectFor, shortDuration } from './focal.js';

	let { ctx, editing, size }: WidgetProps = $props();

	let cw = $state(0);
	let ch = $state(0);
	const shape = $derived(shapeOf(size));

	// A minute tick, only so a day with several sessions moves to the one still
	// ahead. Nothing here counts down.
	let tickN = $state(0);
	$effect(() => {
		const t = setInterval(() => (tickN += 1), 60_000);
		return () => clearInterval(t);
	});
	const nowMin = $derived.by(() => {
		void tickN;
		if (!ctx.isToday) return undefined;
		const d = new Date();
		return d.getHours() * 60 + d.getMinutes();
	});

	const focal = $derived(
		focalProjectFor({
			projects: ctx.projects,
			plan: ctx.plan,
			profile: ctx.profile,
			date: ctx.date,
			nowMin
		})
	);
	const hasProjects = $derived((ctx.projects?.list.length ?? 0) > 0);
	const loading = $derived(ctx.planLoading && !ctx.plan);

	// ── When it lives, said in the block's own register ────────────────────────
	const clockOf = (iso: string) => {
		const h = Number(iso.slice(11, 13));
		const m = iso.slice(14, 16);
		if (!ctx.hour12) return `${String(((h % 24) + 24) % 24).padStart(2, '0')}:${m}`;
		const hh = ((h % 24) + 24) % 24;
		return `${hh % 12 === 0 ? 12 : hh % 12}:${m} ${hh < 12 ? 'AM' : 'PM'}`;
	};
	// One reader over the WHOLE day, so a session's rough label is clamped to the
	// same container the timeline clamps it to and the two surfaces cannot name
	// different parts of the day for one block.
	const say = $derived(roughReader(ctx.plan?.blocks ?? []));
	const block = $derived(focal?.block ?? null);
	const sessionMin = $derived.by(() => {
		if (!block) return 0;
		const s = spanOfBlock(block);
		return s.end - s.start;
	});

	// The line about what the person DID. Only their own logged minutes, only when
	// there are some, and never on a project they declared leisure (§4.1): a
	// counter on something you do for its own sake costs enjoyment, and opting in
	// does not protect against it.
	const didLine = $derived(
		focal && focal.measurable && focal.loggedTodayMin > 0
			? `You put in ${shortDuration(focal.loggedTodayMin)} on this${ctx.isToday ? ' today' : ''}.`
			: ''
	);

	const stepTitle = $derived(focal?.step?.title ?? '');
	/** Every blocker, none quietly dropped, and no doubled full stop when a step
	 *  title already ends in one. */
	const waitingLine = $derived.by(() => {
		const names = (focal?.blockers ?? []).map((b) => b.replace(/[.\s]+$/, '')).filter(Boolean);
		return names.length ? `Waiting on ${names.join(', ')}.` : '';
	});
	const emptyLine = $derived(
		hasProjects ? 'Nothing on a project today.' : 'No projects going right now.'
	);

	function openIt() {
		if (editing || !focal) return;
		if (ctx.openProject) ctx.openProject({ projectId: focal.project.id, stepId: focal.step?.id });
		else if (block) ctx.focusBlock?.(block.uid);
	}
	const canOpen = $derived(!!focal && (!!ctx.openProject || !!block));
</script>

<div
	bind:clientWidth={cw}
	bind:clientHeight={ch}
	class="flex h-full w-full flex-col overflow-hidden rounded-xl border"
>
	{#if loading}
		<div class="flex h-full flex-col justify-center gap-2 p-3">
			<div class="h-3 w-1/2 animate-pulse rounded bg-muted/60"></div>
			<div class="h-4 w-4/5 animate-pulse rounded bg-muted/60"></div>
		</div>
	{:else if !focal}
		<!-- Quiet on purpose. A stalled or finished project earns no red state, no
		     overdue marker and no "start something" nudge (§4.5). -->
		<div
			class="flex h-full flex-col items-center justify-center gap-1.5 p-3 text-center text-muted-foreground"
		>
			<PauseCircle class="size-5 text-primary/60" />
			{#if shape !== 'micro' || ch >= 110}
				<span class="text-xs">{emptyLine}</span>
			{/if}
		</div>
	{:else if shape === 'micro'}
		<!-- tile: the project, and the step under it if the box has the room. -->
		<button
			type="button"
			class="flex h-full w-full flex-col items-center justify-center gap-1 p-2 text-center transition-colors hover:bg-muted/40 disabled:hover:bg-transparent"
			disabled={editing || !canOpen}
			onclick={openIt}
		>
			<FolderKanban class="size-5 shrink-0 text-primary" />
			<span class="line-clamp-2 text-xs font-medium">{focal.project.title}</span>
			{#if stepTitle && ch >= 120}
				<span class="w-full truncate text-[11px] text-muted-foreground">{stepTitle}</span>
			{/if}
		</button>
	{:else if shape === 'strip'}
		<!-- wide / banner: one row — project, step, and where it sits today. -->
		<button
			type="button"
			class="flex h-full w-full items-center gap-3 px-3 text-left transition-colors hover:bg-muted/40 disabled:hover:bg-transparent"
			disabled={editing || !canOpen}
			onclick={openIt}
		>
			<span class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
				<FolderKanban class="size-4 text-primary" />
			</span>
			<span class="min-w-0 flex-1">
				<span class="block truncate text-sm font-medium">{focal.project.title}</span>
				<span class="block truncate text-xs text-muted-foreground"
					>{stepTitle || didLine || 'Ready when you are.'}</span
				>
			</span>
			{#if block && cw >= 260}
				{#if say.isRough(block)}
					<span
						class="flex shrink-0 items-center gap-1 text-xs whitespace-nowrap text-muted-foreground"
					>
						<Hourglass class="size-3" />{say.where(block)}
						<span class="sr-only">, {ROUGH_HINT}</span>
					</span>
				{:else}
					<span class="shrink-0 text-xs tabular-nums text-muted-foreground"
						>{clockOf(block.start)}</span
					>
				{/if}
			{/if}
			{#if canOpen}
				<ChevronRight class="size-4 shrink-0 text-muted-foreground" />
			{/if}
		</button>
	{:else}
		<!-- rail / card / rich: the project, the step, its session, and the queue
		     behind it when the box is tall enough to hold one. -->
		<div class="flex shrink-0 items-center gap-2.5 px-4 pt-3 pb-2">
			<span class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
				<FolderKanban class="size-4 text-primary" />
			</span>
			<span class="min-w-0 flex-1">
				<span class="block text-[10px] font-medium tracking-wide text-muted-foreground uppercase"
					>Project time</span
				>
				<span class="block truncate font-display text-base font-semibold tracking-tight"
					>{focal.project.title}</span
				>
			</span>
		</div>

		<div class="min-h-0 flex-1 overflow-auto px-4 pb-3">
			<!-- The accent is the SESSION's kind. With no session placed there is no
			     kind to take one from, and painting work blue over a project the
			     person calls leisure would be the surface asserting a register they
			     never declared. -->
			<div
				class="rounded-lg bg-muted/40 px-3 py-2 {block ? 'border-l-2' : ''}"
				style={block ? `border-color: var(--kind-${block.kind})` : ''}
			>
				{#if stepTitle}
					<span class="block text-sm font-medium text-foreground">{stepTitle}</span>
				{:else}
					<span class="block text-sm text-muted-foreground">No step picked out yet.</span>
				{/if}
				{#if block}
					<span class="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
						{#if say.isRough(block)}
							<Hourglass class="size-3 shrink-0" />
							{say.label(block)}
							<span class="sr-only">, {ROUGH_HINT}</span>
						{:else}
							{clockOf(block.start)}–{clockOf(block.end)}
							{#if sessionMin > 0}&nbsp;· {shortDuration(sessionMin)}{/if}
						{/if}
					</span>
				{:else}
					<span class="mt-0.5 block text-xs text-muted-foreground"
						>Not on today's timeline yet.</span
					>
				{/if}
			</div>

			{#if waitingLine}
				<!-- The dependency is named, not hidden: a step severed from what it
				     waits on is the one that gets delayed forever. -->
				<p class="mt-2 text-xs text-muted-foreground">{waitingLine}</p>
			{/if}

			{#if didLine}
				<p class="mt-2 text-xs text-foreground">{didLine}</p>
			{/if}

			{#if shape === 'rich' && focal.upcoming.length && ch >= 260}
				<div class="mt-3 border-t pt-2">
					<!-- "Then", never "Behind" — `ProjectHealth` already spends that word
					     on lateness, and a queue heading must not read as one. -->
					<p class="mb-1 text-[10px] font-medium tracking-wide text-muted-foreground uppercase">
						Then
					</p>
					<ul class="space-y-1">
						{#each focal.upcoming as s (s.id)}
							<li class="flex items-center gap-2 text-xs text-muted-foreground">
								<span class="size-1.5 shrink-0 rounded-full bg-muted-foreground/40"></span>
								<span class="truncate">{s.title}</span>
							</li>
						{/each}
					</ul>
				</div>
			{/if}
		</div>

		{#if canOpen}
			<button
				type="button"
				class="flex shrink-0 items-center gap-1.5 border-t px-4 py-2 text-left text-xs font-medium text-primary transition-colors hover:bg-muted/40 disabled:hover:bg-transparent"
				disabled={editing}
				onclick={openIt}
			>
				{ctx.openProject ? 'Open the project' : 'Show on timeline'}
				<ChevronRight class="size-3.5" />
			</button>
		{/if}
	{/if}
</div>
