<script lang="ts">
	/**
	 * The board view of a project: one column per stored step status, blocked
	 * as a badge (derived state, never a column). Desktop gets hand-rolled
	 * HTML5 drag (the reader.svelte pattern); the card menu is the primary
	 * affordance everywhere else, since HTML5 drag does not exist on touch.
	 * Owners move anything and decide assignments; a member moves the steps
	 * assigned to them. Pure component: all persistence rides the callbacks.
	 */
	import type { ProjectDetail, ProjectMember, ProjectStep, ProjectStepStatus } from '@pendi/types';
	import { MoreHorizontal } from '@lucide/svelte';
	import * as DropdownMenu from '@pendi/ui/dropdown-menu';
	import { formatDuration } from '@pendi/types';
	import { memberColor, memberColorMuted } from './member-colors.js';

	let {
		detail,
		members = [],
		isOwner,
		meId,
		onMove,
		onAssign,
		onEditStep,
		onUnchain,
		onSetDeadline
	}: {
		detail: ProjectDetail;
		members?: ProjectMember[];
		isOwner: boolean;
		meId: string | null;
		onMove: (step: ProjectStep, to: ProjectStepStatus) => Promise<void>;
		onAssign: (step: ProjectStep, userId: string | null) => Promise<void>;
		onEditStep: (step: ProjectStep) => void;
		/** Owner: clear this step's dependencies — it can run in parallel. */
		onUnchain?: (step: ProjectStep) => Promise<void>;
		/** Any view can set the step's finish target (shared data, many doors). */
		onSetDeadline?: (step: ProjectStep) => void;
	} = $props();

	const COLUMNS: { v: ProjectStepStatus; l: string }[] = [
		{ v: 'todo', l: 'To do' },
		{ v: 'in-progress', l: 'In progress' },
		{ v: 'done', l: 'Done' }
	];

	const planFor = $derived(new Map(detail.schedule.steps.map((p) => [p.stepId, p])));
	const byStatus = $derived((status: ProjectStepStatus) =>
		detail.steps.filter((s) => s.status === status)
	);
	const memberOf = (userId?: string) => members.find((m) => m.user.id === userId);
	const waitsOn = (s: ProjectStep) =>
		detail.steps
			.filter((x) => s.dependsOn.includes(x.id) && x.status !== 'done')
			.map((x) => x.title)
			.join(', ');

	// Moving a card = doing the work: the owner, or the person who ACCEPTED
	// the hand-off (a proposed one isn't yours until you say yes).
	const canMove = (s: ProjectStep) =>
		isOwner ||
		(meId != null && s.assignee === meId && (s.assigneeStatus ?? 'accepted') === 'accepted');

	// HTML5 drag (desktop): the dragged step id + the hovered column.
	let dragging = $state<string | null>(null);
	let dropCol = $state<ProjectStepStatus | null>(null);
	async function drop(to: ProjectStepStatus) {
		const s = detail.steps.find((x) => x.id === dragging);
		dragging = null;
		dropCol = null;
		if (s && s.status !== to && canMove(s)) await onMove(s, to);
	}
</script>

<div
	class="-mx-1 flex snap-x gap-2 overflow-x-auto px-1 pb-1 sm:mx-0 sm:grid sm:grid-cols-3 sm:overflow-visible sm:px-0"
>
	{#each COLUMNS as col (col.v)}
		{@const cards = byStatus(col.v)}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			role="group"
			aria-label="{col.l} column"
			class="min-w-[240px] shrink-0 snap-start rounded-xl border bg-muted/20 p-2 transition-colors sm:min-w-0 {dropCol ===
				col.v && dragging
				? 'bg-primary/10 ring-1 ring-primary/40'
				: ''}"
			ondragover={(e) => {
				e.preventDefault();
				dropCol = col.v;
			}}
			ondragleave={() => dropCol === col.v && (dropCol = null)}
			ondrop={(e) => {
				e.preventDefault();
				void drop(col.v);
			}}
		>
			<p class="px-1 pb-2 text-xs font-medium text-muted-foreground">
				{col.l}
				{#if cards.length}
					<span class="tabular-nums">· {cards.length}</span>
				{/if}
			</p>
			<ul class="space-y-1.5">
				{#each cards as s (s.id)}
					{@const plan = planFor.get(s.id)}
					{@const done = s.status === 'done'}
					{@const owner = memberOf(s.assignee)}
					{@const movable = canMove(s)}
					<li
						class="group rounded-lg border bg-card p-2.5 text-sm transition-shadow {done
							? 'opacity-60'
							: ''} {dragging === s.id ? 'opacity-50 ring-1 ring-primary/40' : ''} {movable
							? 'cursor-grab active:cursor-grabbing'
							: ''}"
						draggable={movable}
						ondragstart={(e) => {
							dragging = s.id;
							e.dataTransfer?.setData('text/plain', s.id);
						}}
						ondragend={() => {
							dragging = null;
							dropCol = null;
						}}
					>
						<div class="flex items-start gap-2">
							<span class="min-w-0 flex-1 leading-snug {done ? 'line-through' : ''}">
								{s.title}
							</span>
							<DropdownMenu.Root>
								<DropdownMenu.Trigger
									class="shrink-0 rounded-md p-1 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 pointer-coarse:opacity-100 hover:bg-muted focus-visible:opacity-100"
									aria-label="Step actions for {s.title}"
								>
									<MoreHorizontal class="size-3.5" />
								</DropdownMenu.Trigger>
								<DropdownMenu.Content align="end" class="w-44">
									{#if movable}
										{#each COLUMNS as target (target.v)}
											{#if target.v !== s.status}
												<DropdownMenu.Item onclick={() => onMove(s, target.v)}>
													Move to {target.l}
												</DropdownMenu.Item>
											{/if}
										{/each}
										{#if onSetDeadline}
											<DropdownMenu.Item onclick={() => onSetDeadline(s)}>
												{s.targetDate
													? `Finish by ${s.targetDate.slice(5)}…`
													: 'Set a finish date…'}
											</DropdownMenu.Item>
										{/if}
									{/if}
									{#if members.length > 1}
										<DropdownMenu.Separator />
										<DropdownMenu.Sub>
											<DropdownMenu.SubTrigger>Assign to</DropdownMenu.SubTrigger>
											<DropdownMenu.SubContent>
												{#each members as m (m.user.id)}
													<DropdownMenu.Item
														disabled={s.assignee === m.user.id}
														onclick={() => onAssign(s, m.user.id)}
													>
														<span
															class="mr-1.5 size-2 rounded-full"
															style="background:{memberColor(m.user.id)}"
														></span>
														{m.user.name}
													</DropdownMenu.Item>
												{/each}
												<DropdownMenu.Item disabled={!s.assignee} onclick={() => onAssign(s, null)}>
													Nobody yet
												</DropdownMenu.Item>
											</DropdownMenu.SubContent>
										</DropdownMenu.Sub>
									{/if}
									{#if isOwner}
										<DropdownMenu.Separator />
										{#if s.dependsOn.length}
											<DropdownMenu.Item onclick={() => onUnchain?.(s)}>
												Doesn't need to wait
											</DropdownMenu.Item>
										{/if}
										<DropdownMenu.Item onclick={() => onEditStep(s)}>Edit step</DropdownMenu.Item>
									{/if}
								</DropdownMenu.Content>
							</DropdownMenu.Root>
						</div>
						<div class="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
							{#if owner}
								{@const pending = s.assigneeStatus === 'proposed'}
								<span
									class="rounded-full px-1.5 py-0.5 {pending ? 'opacity-60' : ''}"
									style="background:{memberColorMuted(
										owner.user.id
									)}; box-shadow: inset 0 0 0 1px {memberColor(owner.user.id)}"
									title={pending
										? `${owner.user.name} hasn't picked this up yet`
										: `Assigned to ${owner.user.name}`}
								>
									{owner.user.name}{pending ? ' · asked' : ''}
								</span>
							{/if}
							{#if !done && plan}
								<span class="tabular-nums text-muted-foreground">
									{formatDuration(Math.max(0, plan.effortMin - s.loggedMin))}
								</span>
							{/if}
							{#if !done && plan?.blocked}
								<span
									class="rounded-full bg-muted px-1.5 py-0.5 text-muted-foreground"
									title="Waits on {waitsOn(s)}"
								>
									waits
								</span>
							{/if}
							{#if !done && plan?.critical}
								<span
									class="rounded-full bg-primary/10 px-1.5 py-0.5 text-primary"
									title="No slack. A slip here moves the finish."
								>
									no slack
								</span>
							{/if}
							{#if s.targetDate && !done}
								<span class="text-muted-foreground">{s.targetDate.slice(5)}</span>
							{/if}
						</div>
					</li>
				{/each}
				{#if !cards.length}
					<li class="rounded-lg border border-dashed p-3 text-center text-xs text-muted-foreground">
						Nothing here yet.
					</li>
				{/if}
			</ul>
		</div>
	{/each}
</div>
