<script lang="ts">
	/**
	 * The timeline view of a project: one calm bar per step from its planned
	 * start to its planned finish (the engine's capacity fill), colored by
	 * assignee so everyone can see who is doing what; markers for today, the
	 * due date, the projected landing, and the pooled buffer (docs/PROJECTS.md
	 * — the buffer is visible, per-step slack is only a faint extension).
	 *
	 * Two orientations from one component, container-driven: wide hosts get
	 * the classic horizontal chart (rows = steps, time runs right); narrow
	 * hosts get a VERTICAL chart — time runs DOWN, so scrolling is scrolling
	 * into the future, and parallel steps sit side by side in lanes (the
	 * parallelism is literally visible). Pure presentational: no api calls.
	 */
	import type { ProjectMember, ProjectSchedule, ProjectStep, ProjectStepPlan } from '@pendi/types';
	import { addDays } from '@pendi/engine';
	import { formatDuration } from '@pendi/types';
	import { CalendarDays, Check } from '@lucide/svelte';
	import * as Avatar from '@pendi/ui/avatar';
	import * as DropdownMenu from '@pendi/ui/dropdown-menu';
	import { initialsFromName } from '$lib/avatar.js';
	import { memberColor, memberHsl } from './member-colors.js';

	let {
		steps,
		schedule,
		members = [],
		targetDate = null,
		refDate = new Date().toISOString().slice(0, 10),
		isOwner = false,
		meId = null,
		avatarUrls = {},
		dayCapacityMin = 60,
		onAssign,
		onResizeEffort,
		onOpenDay,
		onUnchain,
		onMoveStart,
		onMarkDone,
		onSetDeadline,
		onEditDayBudget,
		onReopen
	}: {
		steps: ProjectStep[];
		schedule: ProjectSchedule;
		members?: ProjectMember[];
		targetDate?: string | null;
		refDate?: string;
		/** The owner steers every bar; a delegate steers the steps they PICKED
		 *  UP (assignment itself is every member's move, consent guards it). */
		isOwner?: boolean;
		meId?: string | null;
		/** Resolved avatar URLs per userId (null/absent → initials fallback). */
		avatarUrls?: Record<string, string | null>;
		/** Minutes one working day holds — the drag's day→effort conversion. */
		dayCapacityMin?: number;
		onAssign?: (step: ProjectStep, userId: string | null) => Promise<void>;
		onResizeEffort?: (step: ProjectStep, estimateMin: number) => Promise<void>;
		/** Jump to a specific day's Today view — the bar menu offers the step's
		 *  planned session days so the allotment can be checked in place. */
		onOpenDay?: (date: string) => void;
		/** Owner: clear a blocked step's dependencies — it runs in parallel. */
		onUnchain?: (step: ProjectStep) => Promise<void>;
		/** Dragging a bar's START grip writes the step's not-before date. */
		onMoveStart?: (step: ProjectStep, date: string) => Promise<void>;
		/** Any view can finish work: rides the same log the board uses. */
		onMarkDone?: (step: ProjectStep) => Promise<void>;
		/** Any view can set the step's finish target. */
		onSetDeadline?: (step: ProjectStep) => void;
		/** Tap a day cell inside a bar to pin that day's minutes for the step. */
		onEditDayBudget?: (step: ProjectStep, date: string, minutes: number) => void;
		/** Undo a mistaken "done" — the step reopens where it left off. */
		onReopen?: (step: ProjectStep) => Promise<void>;
	} = $props();

	// Container-driven orientation: narrow hosts read time top-to-bottom.
	let cw = $state(0);
	const vertical = $derived(cw > 0 && cw < 560);
	/** Vertical scale — one day of the plan is this many pixels tall. */
	const PXV = 32;

	// Drag-to-resize (owner, or the delegate who picked the step up): the
	// bar's far edge sets the step's EFFORT — days dragged convert at the
	// project's daily capacity; the engine then recomputes the real dates
	// (you declare work, the schedule stays honest).
	let drag = $state<{
		stepId: string;
		startPos: number;
		pxPerDay: number;
		baseDays: number;
		ghostDays: number;
		axisY: boolean;
	} | null>(null);
	const stepById = $derived(new Map(steps.map((s) => [s.id, s])));
	function ghostEffort(stepId: string, ghostDays: number, baseDays: number): number {
		const est = stepById.get(stepId)?.estimateMin ?? 60;
		const next = est + (ghostDays - baseDays) * dayCapacityMin;
		return Math.max(5, Math.round(next / 5) * 5);
	}
	// Whose bar may stretch: the owner's hand reaches every step; a delegate's
	// reaches the steps they PICKED UP (a proposed hand-off isn't theirs yet).
	function canResize(s: ProjectStep): boolean {
		if (!onResizeEffort) return false;
		if (isOwner) return true;
		return meId != null && s.assignee === meId && (s.assigneeStatus ?? 'accepted') === 'accepted';
	}
	function startResize(e: PointerEvent, s: ProjectStep, baseDays: number, axisY: boolean) {
		if (!canResize(s)) return;
		e.stopPropagation();
		e.preventDefault();
		let pxPerDay = PXV;
		if (!axisY) {
			const cell = (e.currentTarget as HTMLElement).closest('[data-gantt-row]');
			if (!cell) return;
			pxPerDay = (cell as HTMLElement).clientWidth / domain.span;
		}
		drag = {
			stepId: s.id,
			startPos: axisY ? e.clientY : e.clientX,
			pxPerDay,
			baseDays,
			ghostDays: baseDays,
			axisY
		};
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
	}
	function moveResize(e: PointerEvent) {
		if (!drag) return;
		const pos = drag.axisY ? e.clientY : e.clientX;
		const delta = Math.round((pos - drag.startPos) / drag.pxPerDay);
		drag = { ...drag, ghostDays: Math.max(1, drag.baseDays + delta) };
	}
	async function endResize() {
		if (!drag) return;
		const { stepId, ghostDays, baseDays } = drag;
		drag = null;
		if (ghostDays === baseDays) return;
		const s = stepById.get(stepId);
		if (s) await onResizeEffort?.(s, ghostEffort(stepId, ghostDays, baseDays));
	}

	const waitsOn = (s: ProjectStep) =>
		steps
			.filter((x) => s.dependsOn.includes(x.id) && x.status !== 'done')
			.map((x) => x.title)
			.join(', ');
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
	const off = (iso: string) => Math.min(domain.span, Math.max(0, daysBetween(domain.min, iso)));
	const pct = (iso: string) => (off(iso) / domain.span) * 100;
	const widthPct = (from: string, to: string) =>
		Math.max((Math.max(daysBetween(from, to), 0) + 1) / domain.span, 0.01) * 100;

	const fmt = (iso: string) => `${iso.slice(5, 7)}/${iso.slice(8, 10)}`;

	// The date axis: EVERY day gets a gridline and a label (the horizontal
	// chart guarantees 14px per day via its min-width; the vertical one 32px),
	// with the month boundary emphasized so long spans stay legible.
	const ticks = $derived.by(() => {
		const out: { date: string; major: boolean }[] = [];
		for (let i = 0; i <= domain.span; i++) {
			const date = addDays(domain.min, i);
			out.push({ date, major: date.endsWith('-01') || i === 0 });
		}
		return out;
	});

	const bufferEnd = $derived(
		schedule.projectedFinish && schedule.bufferDays > 0
			? addDays(schedule.projectedFinish, Math.round(schedule.bufferDays))
			: null
	);

	// ── Vertical layout: lane-pack the open bars so parallel work sits side
	//    by side (a greedy interval pack, earliest start first). ─────────────
	type VBar = { step: ProjectStep; plan: ProjectStepPlan; startDay: number; days: number };
	const vLayout = $derived.by(() => {
		const bars: (VBar & { lane: number })[] = [];
		const laneEnds: number[] = [];
		const open: VBar[] = [];
		const done: { step: ProjectStep; plan: ProjectStepPlan | undefined }[] = [];
		for (const s of steps) {
			const plan = planFor.get(s.id);
			if (s.status === 'done') {
				done.push({ step: s, plan });
				continue;
			}
			if (!plan?.plannedStart || !plan?.plannedFinish) continue;
			open.push({
				step: s,
				plan,
				startDay: off(plan.plannedStart),
				days: daysBetween(plan.plannedStart, plan.plannedFinish) + 1
			});
		}
		open.sort((a, b) => a.startDay - b.startDay || a.step.id.localeCompare(b.step.id));
		for (const b of open) {
			let lane = laneEnds.findIndex((end) => end <= b.startDay);
			if (lane === -1) {
				lane = laneEnds.length;
				laneEnds.push(0);
			}
			laneEnds[lane] = b.startDay + b.days;
			bars.push({ ...b, lane });
		}
		return { bars, lanes: Math.max(1, laneEnds.length), done };
	});

	// Bars are HSL so saturation is a live axis: the base fill sits desaturated
	// and each SESSION day's cell saturates with how much work lands on it —
	// heavier days read visibly hotter. Solo projects use the warm base hue.
	const SOLO_HUE = 25;
	const hslFor = (hue: string | null, sat: number, light: number, alpha = 1) =>
		hue ? memberHsl(hue, sat, light, alpha) : `hsl(${SOLO_HUE} ${sat}% ${light}% / ${alpha})`;
	const daySat = (minutes: number) =>
		Math.round(25 + 60 * Math.min(1, minutes / Math.max(dayCapacityMin, 1)));
	const sessionMinutesOn = (plan: ProjectStepPlan, date: string): number =>
		plan.sessions.find((x) => x.date === date)?.minutes ?? 0;
	const dayCellDates = (startDay: number, days: number): string[] =>
		Array.from({ length: Math.max(days, 1) }, (_, i) => addDays(domain.min, startDay + i));

	const barBg = (hue: string | null, blocked: boolean) =>
		`background:${hslFor(hue, 18, 62, 0.28)}; border-color:${hslFor(hue, 55, 55)}; ${
			blocked
				? 'background-image: repeating-linear-gradient(45deg, transparent, transparent 4px, color-mix(in oklch, var(--color-muted-foreground) 25%, transparent) 4px, color-mix(in oklch, var(--color-muted-foreground) 25%, transparent) 6px);'
				: ''
		}`;

	// Drag-to-MOVE (the start grip): shifting a bar writes the step's
	// start-no-earlier-than date; the engine reflows everything downstream.
	let move = $state<{
		stepId: string;
		startPos: number;
		pxPerDay: number;
		baseStart: number;
		ghostStart: number;
		axisY: boolean;
	} | null>(null);
	function startMove(e: PointerEvent, s: ProjectStep, baseStart: number, axisY: boolean) {
		if (!canResize(s) || !onMoveStart) return;
		e.stopPropagation();
		e.preventDefault();
		let pxPerDay = PXV;
		if (!axisY) {
			const cell = (e.currentTarget as HTMLElement).closest('[data-gantt-row]');
			if (!cell) return;
			pxPerDay = (cell as HTMLElement).clientWidth / domain.span;
		}
		move = {
			stepId: s.id,
			startPos: axisY ? e.clientY : e.clientX,
			pxPerDay,
			baseStart,
			ghostStart: baseStart,
			axisY
		};
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
	}
	function moveMove(e: PointerEvent) {
		if (!move) return;
		const pos = move.axisY ? e.clientY : e.clientX;
		const delta = Math.round((pos - move.startPos) / move.pxPerDay);
		move = { ...move, ghostStart: Math.max(0, Math.min(domain.span - 1, move.baseStart + delta)) };
	}
	async function endMove() {
		if (!move) return;
		const { stepId, ghostStart, baseStart } = move;
		move = null;
		if (ghostStart === baseStart) return;
		const s = stepById.get(stepId);
		if (s) await onMoveStart?.(s, addDays(domain.min, ghostStart));
	}
</script>

<!-- The bar's menu — identical in both orientations: honesty first, then the
     day links, then the hand-off roster. -->
{#snippet barMenu(s: ProjectStep, plan: ProjectStepPlan)}
	<DropdownMenu.Content align="start" class="w-52">
		{#if onOpenDay && plan.sessions.length}
			{#if plan.blocked}
				<!-- The dates are the PLAN; a day only holds work you can start. -->
				<DropdownMenu.Label class="text-xs font-normal">
					Waits on <span class="font-medium">{waitsOn(s)}</span>. It lands on a day once that's
					done.
				</DropdownMenu.Label>
				{#if isOwner && onUnchain}
					<DropdownMenu.Item onclick={() => onUnchain(s)}>
						It doesn't need to wait
					</DropdownMenu.Item>
				{/if}
			{:else if s.assignee && s.assigneeStatus === 'proposed'}
				<DropdownMenu.Label class="text-xs font-normal">
					Waiting for {memberOf(s.assignee)?.user.name ?? 'them'} to pick this up.
				</DropdownMenu.Label>
			{:else if s.assignee && meId != null && s.assignee !== meId}
				<DropdownMenu.Label class="text-xs font-normal">
					{memberOf(s.assignee)?.user.name ?? 'A teammate'}'s work. It lands on their days, not
					yours.
				</DropdownMenu.Label>
			{:else}
				<DropdownMenu.Label class="text-xs">See it on your day</DropdownMenu.Label>
				{#each plan.sessions.slice(0, 3) as sess (sess.date)}
					<DropdownMenu.Item onclick={() => onOpenDay?.(sess.date)}>
						<CalendarDays class="mr-1.5 size-3.5 text-muted-foreground" />
						{fmt(sess.date)}
						<span class="ml-auto text-[11px] text-muted-foreground">
							{formatDuration(sess.minutes)}
						</span>
					</DropdownMenu.Item>
				{/each}
				{#if plan.sessions.length > 3}
					<DropdownMenu.Label class="text-[10px] font-normal text-muted-foreground">
						and {plan.sessions.length - 3} more days
					</DropdownMenu.Label>
				{/if}
			{/if}
		{/if}
		{#if canResize(s) && (onMarkDone || onSetDeadline)}
			<DropdownMenu.Separator />
			{#if onMarkDone}
				<DropdownMenu.Item onclick={() => onMarkDone(s)}>
					<Check class="mr-1.5 size-3.5 text-muted-foreground" /> Mark it done
				</DropdownMenu.Item>
			{/if}
			{#if onSetDeadline}
				<DropdownMenu.Item onclick={() => onSetDeadline(s)}>
					<CalendarDays class="mr-1.5 size-3.5 text-muted-foreground" />
					{s.targetDate ? `Finish by ${fmt(s.targetDate)}…` : 'Set a finish date…'}
				</DropdownMenu.Item>
			{/if}
		{/if}
		{#if onAssign && members.length > 1}
			{#if (onOpenDay && plan.sessions.length) || (canResize(s) && (onMarkDone || onSetDeadline))}
				<DropdownMenu.Separator />
			{/if}
			<DropdownMenu.Label class="text-xs">Hand this step to</DropdownMenu.Label>
			{#each members as m (m.user.id)}
				<DropdownMenu.Item
					disabled={s.assignee === m.user.id}
					onclick={() => onAssign?.(s, m.user.id)}
				>
					<span class="mr-1.5 size-2 rounded-full" style="background:{memberColor(m.user.id)}"
					></span>
					{m.user.name}
				</DropdownMenu.Item>
			{/each}
			<DropdownMenu.Item disabled={!s.assignee} onclick={() => onAssign?.(s, null)}>
				Nobody yet
			</DropdownMenu.Item>
		{/if}
	</DropdownMenu.Content>
{/snippet}

{#snippet stepAvatar(ownerMember: ProjectMember, s: ProjectStep, cls: string)}
	<Avatar.Root
		class="pointer-events-none ring-1 {cls} {s.assigneeStatus === 'proposed' ? 'opacity-50' : ''}"
		style="--tw-ring-color: {memberColor(ownerMember.user.id)}"
	>
		{#if avatarUrls[ownerMember.user.id]}
			<Avatar.Image src={avatarUrls[ownerMember.user.id]} alt="" />
		{/if}
		<Avatar.Fallback class="text-[8px]">
			{initialsFromName(ownerMember.user.name)}
		</Avatar.Fallback>
	</Avatar.Root>
{/snippet}

<div bind:clientWidth={cw}>
	{#if vertical}
		<!-- ── Vertical: time runs DOWN; scrolling scrolls into the future. ── -->
		<div class="grid gap-x-2" style="grid-template-columns: 3.25rem 1fr">
			<!-- Date gutter -->
			<div class="relative" style="height: {domain.span * PXV}px" aria-hidden="true">
				{#each ticks as t (t.date)}
					<span
						class="absolute right-0 -translate-y-1/2 text-[9px] tabular-nums {t.major
							? 'font-semibold text-muted-foreground'
							: 'text-muted-foreground/80'}"
						style="top:{off(t.date) * PXV}px"
					>
						{t.major ? fmt(t.date) : t.date.slice(8, 10)}
					</span>
				{/each}
			</div>

			<div class="relative" style="height: {domain.span * PXV}px">
				<!-- Gridlines + markers behind the lanes. -->
				<div class="pointer-events-none absolute inset-0" aria-hidden="true">
					{#each ticks as t (t.date)}
						<div
							class="absolute inset-x-0 border-t {t.major ? 'border-border' : 'border-border/40'}"
							style="top:{off(t.date) * PXV}px"
						></div>
					{/each}
					{#if bufferEnd && schedule.projectedFinish}
						<div
							class="absolute inset-x-0 bg-muted/50"
							style="top:{off(schedule.projectedFinish) * PXV}px; height:{(off(bufferEnd) -
								off(schedule.projectedFinish)) *
								PXV}px"
							title="The pooled buffer"
						></div>
					{/if}
					<div
						class="absolute inset-x-0 border-t border-dashed border-foreground/30"
						style="top:{off(refDate) * PXV}px"
					>
						<span class="absolute top-0.5 right-1 text-[10px] text-muted-foreground">today</span>
					</div>
					{#if targetDate}
						<div
							class="absolute inset-x-0 border-t border-muted-foreground/50"
							style="top:{off(targetDate) * PXV}px"
						>
							<span class="absolute top-0.5 right-1 text-[10px] text-muted-foreground">
								due {fmt(targetDate)}
							</span>
						</div>
					{/if}
					{#if schedule.projectedFinish}
						<div
							class="absolute inset-x-0 border-t border-primary/50"
							style="top:{off(schedule.projectedFinish) * PXV}px"
						>
							<span class="absolute top-0.5 left-1 text-[10px] text-primary">
								lands ≈ {fmt(schedule.projectedFinish)}
							</span>
						</div>
					{/if}
				</div>

				<!-- Lane-packed bars: parallel work sits side by side. -->
				{#each vLayout.bars as b (b.step.id)}
					{@const s = b.step}
					{@const plan = b.plan}
					{@const owner = memberOf(s.assignee)}
					{@const hue = owner ? owner.user.id : null}
					{@const ghost = drag?.stepId === s.id ? drag.ghostDays : null}
					{@const ghostStart = move?.stepId === s.id ? move.ghostStart : null}
					{@const barDays = b.days}
					{@const laneW = 100 / vLayout.lanes}
					{@const barStyle = `top:${(ghostStart ?? b.startDay) * PXV}px; height:${Math.max(
						(ghost ?? barDays) * PXV - 4,
						26
					)}px; left:calc(${b.lane * laneW}% + 1px); width:calc(${laneW}% - 3px); ${barBg(hue, plan.blocked)}`}
					{@const barClass = `absolute rounded-md ${plan.critical ? 'border-l-2 border' : 'border'} ${
						plan.blocked ? 'opacity-60' : ''
					} ${ghost ? 'ring-1 ring-primary/40' : ''} overflow-hidden text-left`}
					{#snippet vBody()}
						{#if !ghost && !ghostStart}
							<!-- Day cells: each planned day saturates with its load. -->
							{#each plan.sessions as sess (sess.date)}
								<span
									class="pointer-events-none absolute inset-x-0"
									style="top:{((off(sess.date) - b.startDay) / Math.max(barDays, 1)) *
										100}%; height:{(1 / Math.max(barDays, 1)) * 100}%; background:{hslFor(
										hue,
										daySat(sess.minutes),
										60,
										0.5
									)}"
									title="{formatDuration(sess.minutes)} on {fmt(sess.date)}"
								></span>
							{/each}
						{/if}
						{#if canResize(s) && onMoveStart}
							<!-- svelte-ignore a11y_no_static_element_interactions -->
							<span
								class="absolute inset-x-0 -top-1 flex h-4 cursor-ns-resize touch-none items-center justify-center"
								aria-hidden="true"
								onpointerdown={(e) => startMove(e, s, b.startDay, true)}
								onpointermove={moveMove}
								onpointerup={endMove}
								onpointercancel={() => (move = null)}
								onclick={(e) => e.stopPropagation()}
							>
								<span class="h-1 w-3 rounded-full bg-foreground/30"></span>
							</span>
						{/if}
						{#if ghostStart != null && ghostStart !== b.startDay}
							<span
								class="absolute -top-4 left-0 rounded bg-popover px-1 text-[10px] whitespace-nowrap text-popover-foreground shadow-sm"
							>
								starts {fmt(addDays(domain.min, ghostStart))}
							</span>
						{/if}
						<span class="flex items-start gap-1 p-1 pl-2">
							{#if owner}
								{@render stepAvatar(owner, s, 'size-4 shrink-0')}
							{/if}
							<span class="min-w-0 flex-1 text-[11px] leading-tight font-medium break-words">
								{s.title}
							</span>
						</span>
						{#if plan.blocked}
							<span
								class="absolute right-1 bottom-1 rounded-full bg-muted px-1.5 text-[9px] text-muted-foreground"
								title="Waits on {waitsOn(s)}"
							>
								waits
							</span>
						{/if}
						{#if ghost}
							<span
								class="absolute -bottom-4 left-0 rounded bg-popover px-1 text-[10px] whitespace-nowrap text-popover-foreground shadow-sm"
							>
								≈ {formatDuration(ghostEffort(s.id, ghost, barDays))} of work
							</span>
						{/if}
						{#if canResize(s)}
							<!-- svelte-ignore a11y_no_static_element_interactions -->
							<span
								class="absolute inset-x-0 -bottom-1 flex h-4 cursor-ns-resize touch-none items-center justify-center"
								aria-hidden="true"
								onpointerdown={(e) => startResize(e, s, barDays, true)}
								onpointermove={moveResize}
								onpointerup={endResize}
								onpointercancel={() => (drag = null)}
								onclick={(e) => e.stopPropagation()}
							>
								<!-- Always-visible grip: the bar tells you it stretches. -->
								<span class="h-1 w-3 rounded-full bg-foreground/30"></span>
							</span>
						{/if}
					{/snippet}
					{#if (onAssign && members.length > 1) || (onOpenDay && plan.sessions.length)}
						<DropdownMenu.Root>
							<DropdownMenu.Trigger
								class={barClass}
								style={barStyle}
								title={plan.critical ? 'No slack. A slip here moves the finish.' : undefined}
								aria-label="{s.title}, {plan.plannedStart
									? fmt(plan.plannedStart)
									: ''} to {plan.plannedFinish ? fmt(plan.plannedFinish) : ''}{owner
									? `, with ${owner.user.name}`
									: ''}"
							>
								{@render vBody()}
							</DropdownMenu.Trigger>
							{@render barMenu(s, plan)}
						</DropdownMenu.Root>
					{:else}
						<div
							class={barClass}
							style={barStyle}
							title={plan.critical ? 'No slack. A slip here moves the finish.' : undefined}
							aria-label="{s.title}, {plan.plannedStart
								? fmt(plan.plannedStart)
								: ''} to {plan.plannedFinish ? fmt(plan.plannedFinish) : ''}{owner
								? `, with ${owner.user.name}`
								: ''}"
						>
							{@render vBody()}
						</div>
					{/if}
					{#if (plan.slackDays ?? 0) >= 1 && plan.plannedFinish && !ghost}
						<div
							class="absolute rounded-b-md border border-t-0 border-dashed border-muted-foreground/30"
							style="top:{(b.startDay + barDays) * PXV}px; height:{Math.round(plan.slackDays ?? 0) *
								PXV}px; left:calc({b.lane * laneW}% + 6px); width:calc({laneW}% - 13px)"
							title="About {Math.round(plan.slackDays ?? 0)} days of slack"
						></div>
					{/if}
				{/each}
			</div>
		</div>

		{#if vLayout.done.length}
			<div class="mt-2 space-y-0.5">
				{#each vLayout.done as d (d.step.id)}
					<p class="flex items-center gap-1.5 text-[11px] text-muted-foreground">
						<Check class="size-3 text-primary" />
						<span class="line-through">{d.step.title}</span>
					</p>
				{/each}
			</div>
		{/if}
	{:else}
		<!-- ── Horizontal: the classic chart for wide hosts. ── -->
		<div class="overflow-x-auto">
			<div class="relative" style="min-width: max(100%, {domain.span * 14}px)">
				<!-- Full-height markers behind the rows. -->
				<div class="pointer-events-none absolute inset-0" aria-hidden="true">
					{#each ticks as t (t.date)}
						<div
							class="absolute inset-y-0 border-l {t.major ? 'border-border' : 'border-border/40'}"
							style="left:{pct(t.date)}%"
						></div>
					{/each}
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

				<!-- The date axis: which calendar day is where. -->
				<div class="relative h-4 text-[9px] text-muted-foreground/80" aria-hidden="true">
					{#each ticks as t (t.date)}
						<span
							class="absolute -translate-x-1/2 tabular-nums {t.major ? 'font-semibold' : ''}"
							style="left:{pct(t.date)}%"
						>
							{t.major ? fmt(t.date) : t.date.slice(8, 10)}
						</span>
					{/each}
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
								<span
									class="ml-1 rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground"
									>waits</span
								>
							{/if}
							{#if done && onReopen && canResize(s)}
								<button
									type="button"
									class="ml-1 text-[10px] text-primary underline-offset-2 hover:underline"
									onclick={() => onReopen(s)}
								>
									reopen
								</button>
							{/if}
						</span>
						<div class="relative h-7" data-gantt-row>
							{#if done}
								<div
									class="absolute top-1/2 h-1 w-2 -translate-y-1/2 rounded-full bg-muted-foreground/40"
									style="left:{plan?.plannedFinish ? pct(plan.plannedFinish) : pct(refDate)}%"
									aria-label="{s.title}, done"
								></div>
							{:else if plan?.plannedStart && plan?.plannedFinish}
								{@const barDays = daysBetween(plan.plannedStart, plan.plannedFinish) + 1}
								{@const ghost = drag?.stepId === s.id ? drag.ghostDays : null}
								{@const ghostStart = move?.stepId === s.id ? move.ghostStart : null}
								{@const startDay = off(plan.plannedStart)}
								{@const barWidth = ghost
									? (ghost / domain.span) * 100
									: widthPct(plan.plannedStart, plan.plannedFinish)}
								{@const barStyle = `left:${((ghostStart ?? startDay) / domain.span) * 100}%; width:${barWidth}%; ${barBg(hue, plan.blocked)}`}
								{@const barClass = `absolute inset-y-1 rounded-md ${
									plan.critical ? 'border-l-2' : 'border'
								} ${plan.blocked ? 'opacity-50' : ''} ${ghost ? 'ring-1 ring-primary/40' : ''}`}
								{#snippet barBody()}
									{#if !ghost && ghostStart == null}
										<!-- Day cells: each planned day saturates with its load. -->
										{@const barDaysH = daysBetween(plan.plannedStart!, plan.plannedFinish!) + 1}
										{#each plan.sessions as sess (sess.date)}
											<span
												class="pointer-events-none absolute inset-y-0"
												style="left:{((off(sess.date) - startDay) / Math.max(barDaysH, 1)) *
													100}%; width:{(1 / Math.max(barDaysH, 1)) * 100}%; background:{hslFor(
													hue,
													daySat(sess.minutes),
													60,
													0.5
												)}"
												title="{formatDuration(sess.minutes)} on {fmt(sess.date)}"
											></span>
										{/each}
									{/if}
									{#if canResize(s) && onMoveStart}
										<!-- svelte-ignore a11y_no_static_element_interactions -->
										<span
											class="absolute inset-y-0 -left-1.5 flex w-4 cursor-ew-resize touch-none items-center justify-center"
											aria-hidden="true"
											onpointerdown={(e) => startMove(e, s, startDay, false)}
											onpointermove={moveMove}
											onpointerup={endMove}
											onpointercancel={() => (move = null)}
											onclick={(e) => e.stopPropagation()}
										>
											<span class="h-3 w-1 rounded-full bg-foreground/30"></span>
										</span>
									{/if}
									{#if ghostStart != null && ghostStart !== startDay}
										<span
											class="absolute -top-4 left-0 rounded bg-popover px-1 text-[10px] whitespace-nowrap text-popover-foreground shadow-sm"
										>
											starts {fmt(addDays(domain.min, ghostStart))}
										</span>
									{/if}
									{#if owner}
										{@render stepAvatar(
											owner,
											s,
											'absolute top-1/2 left-0.5 size-4 -translate-y-1/2'
										)}
									{/if}
									{#if ghost}
										<span
											class="absolute -top-4 right-0 rounded bg-popover px-1 text-[10px] whitespace-nowrap text-popover-foreground shadow-sm"
										>
											≈ {formatDuration(ghostEffort(s.id, ghost, barDays))} of work
										</span>
									{/if}
									{#if canResize(s)}
										<!-- svelte-ignore a11y_no_static_element_interactions -->
										<span
											class="absolute inset-y-0 -right-1.5 flex w-4 cursor-ew-resize touch-none items-center justify-center"
											aria-hidden="true"
											onpointerdown={(e) => startResize(e, s, barDays, false)}
											onpointermove={moveResize}
											onpointerup={endResize}
											onpointercancel={() => (drag = null)}
											onclick={(e) => e.stopPropagation()}
										>
											<!-- Always-visible grip: the bar tells you it stretches. -->
											<span class="h-3 w-1 rounded-full bg-foreground/30"></span>
										</span>
									{/if}
								{/snippet}
								{#if (onAssign && members.length > 1) || (onOpenDay && plan.sessions.length)}
									<DropdownMenu.Root>
										<DropdownMenu.Trigger
											class={barClass}
											style={barStyle}
											title={plan.critical ? 'No slack. A slip here moves the finish.' : undefined}
											aria-label="{s.title}, {fmt(plan.plannedStart)} to {fmt(
												plan.plannedFinish
											)}{owner ? `, with ${owner.user.name}` : ''}"
										>
											{@render barBody()}
										</DropdownMenu.Trigger>
										{@render barMenu(s, plan)}
									</DropdownMenu.Root>
								{:else}
									<div
										class={barClass}
										style={barStyle}
										title={plan.critical ? 'No slack. A slip here moves the finish.' : undefined}
										aria-label="{s.title}, {fmt(plan.plannedStart)} to {fmt(
											plan.plannedFinish
										)}{owner ? `, with ${owner.user.name}` : ''}"
									>
										{@render barBody()}
									</div>
								{/if}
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
			</div>
		</div>
	{/if}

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
