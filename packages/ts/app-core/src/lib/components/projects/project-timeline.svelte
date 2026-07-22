<script lang="ts">
	/**
	 * The project timeline — DEPTH instead of lanes.
	 *
	 * The old chart flattened every step to one depth and packed them into
	 * greedy lanes across the whole domain. Because `dependsOn` is optional and
	 * the engine schedules unchained steps in parallel by design, a normal 5–8
	 * step project produced 5–8 lanes; each title box came out ~7px wide, and
	 * `break-words` then rendered one character per line before clipping. That
	 * is the common case, not an edge one.
	 *
	 * So this view never packs lanes. Two layers, the same grammar as
	 * `@pendi/ui/layered-timeline`. Each layer's own header carries its title
	 * and, where there is somewhere to go back to, its own back control — there
	 * is no separate breadcrumb, because at the top it named the place you were
	 * already standing in and one layer down it restated the header directly
	 * beneath it:
	 *
	 *   L0 · the whole run — one full-width ROW per step (label line, then its
	 *        own track across the project's dates). Parallel work is still
	 *        literally visible: two bars at the same x in adjacent rows.
	 *   L1 · inside a step — its planned days, one row each, with the minutes
	 *        that land on them, the pins, the breaks, and every action the old
	 *        bar menu hid behind a hover-only `title=`.
	 *
	 * One layer at a time on a phone; both at once from 640px. Nothing is
	 * dropped — everything not on screen is exactly one tap away, INCLUDING the
	 * unscheduled steps the old vertical mode silently omitted.
	 *
	 * The track always fits its container, so there is no horizontal scroll and
	 * no fixed label column to keep two coordinate spaces in sync: axis density
	 * follows the measured box, and detail comes from descending rather than
	 * from scrolling.
	 *
	 * Every date here goes through `@internationalized/date` (via
	 * `formatCalendarDate`) — no `Date.parse`, no 86.4M-ms arithmetic, no
	 * hardcoded MM/DD.
	 *
	 * Pure presentational: no api calls.
	 */
	import type {
		NatureTag,
		ProjectMember,
		ProjectSchedule,
		ProjectStep,
		ProjectStepPlan
	} from '@pendi/types';
	import { formatCalendarDate, formatDuration, precisionFor } from '@pendi/types';
	import { onBreak } from '@pendi/engine';
	import { parseDate } from '@internationalized/date';
	import {
		Check,
		ChevronLeft,
		Clock,
		Coffee,
		CalendarDays,
		MoreHorizontal,
		Undo2
	} from '@lucide/svelte';
	import { MediaQuery, SvelteSet } from 'svelte/reactivity';
	import * as Avatar from '@pendi/ui/avatar';
	import { Button } from '@pendi/ui/button';
	import * as DropdownMenu from '@pendi/ui/dropdown-menu';
	import { localDateStr } from '$lib/local-date.js';
	import { initialsFromName } from '$lib/avatar.js';
	import { memberColor, memberTint } from './member-colors.js';

	let {
		steps,
		schedule,
		members = [],
		targetDate = null,
		refDate = localDateStr(),
		natures = [],
		isOwner = false,
		meId = null,
		avatarUrls = {},
		dayCapacityMin = 60,
		openStepId = $bindable(null),
		onAssign,
		onResizeEffort,
		onOpenDay,
		onUnchain,
		onMoveStart,
		onMarkDone,
		onSetDeadline,
		onEditDayBudget,
		onEditBreaks,
		onBreakMany,
		onAssignMany,
		onMarkDoneMany,
		onReopen
	}: {
		steps: ProjectStep[];
		schedule: ProjectSchedule;
		members?: ProjectMember[];
		targetDate?: string | null;
		/** The user's LOCAL today. Defaults to it — never a UTC slice. */
		refDate?: string;
		/** The project's declared register. `leisure` (without `obligation`)
		 *  suppresses the per-day load texture at L0: an ungated counter on time
		 *  taken for its own sake is the WELLBEING_EVIDENCE §4.1 harm. The detail
		 *  stays reachable one tap down, which is a deliberate reach (§0.0). */
		natures?: NatureTag[];
		/** The owner steers every bar; a delegate steers the steps they PICKED
		 *  UP (assignment itself is every member's move, consent guards it). */
		isOwner?: boolean;
		meId?: string | null;
		/** Resolved avatar URLs per userId (null/absent → initials fallback). */
		avatarUrls?: Record<string, string | null>;
		/** Minutes one working day holds — the drag's day→effort conversion. */
		dayCapacityMin?: number;
		/** The descended step, `null` for the whole run. Bindable so a caller can
		 *  land straight on a step (a deep link, a chat hand-off). */
		openStepId?: string | null;
		onAssign?: (step: ProjectStep, userId: string | null) => Promise<void>;
		/** Jump to a specific day's Today view, landed on this step's block. */
		onOpenDay?: (date: string, step: ProjectStep) => void;
		onResizeEffort?: (step: ProjectStep, estimateMin: number) => Promise<void>;
		/** Owner: clear a blocked step's dependencies — it runs in parallel. */
		onUnchain?: (step: ProjectStep) => Promise<void>;
		/** Dragging a bar's START grip writes the step's not-before date. */
		onMoveStart?: (step: ProjectStep, date: string) => Promise<void>;
		/** Any view can finish work: rides the same log the board uses. */
		onMarkDone?: (step: ProjectStep) => Promise<void>;
		/** Any view can set the step's finish target. */
		onSetDeadline?: (step: ProjectStep) => void;
		/** Declare a day's minutes for the step (0 = a rest day). */
		onEditDayBudget?: (step: ProjectStep, date: string, minutes: number) => void;
		/** Declare/clear the step's BREAK periods — days that get literally
		 *  zero minutes; the plan flows around them and resumes after. */
		onEditBreaks?: (step: ProjectStep) => void;
		/** Batch moves over a SELECTION of steps (the timeline's select mode). */
		onBreakMany?: (steps: ProjectStep[]) => void;
		onAssignMany?: (steps: ProjectStep[], userId: string | null) => Promise<void>;
		onMarkDoneMany?: (steps: ProjectStep[]) => Promise<void>;
		/** Undo a mistaken "done" — the step reopens where it left off. */
		onReopen?: (step: ProjectStep) => Promise<void>;
	} = $props();

	// ── Dates. One calendar, `@internationalized/date`, everywhere. ──────────
	const cd = (iso: string) => parseDate(iso.slice(0, 10));
	/** Whole calendar days from `a` to `b` (positive when `b` is later). */
	const dayDiff = (a: string, b: string) => cd(b).compare(cd(a));
	const shiftDays = (iso: string, n: number) => cd(iso).add({ days: n }).toString();
	/** Locale-aware, never a hardcoded MM/DD. Matches the cards above the chart. */
	const fmtDate = (iso: string) => formatCalendarDate(iso);
	const fmtDayFull = (iso: string) =>
		formatCalendarDate(iso, { weekday: 'short', month: 'short', day: 'numeric' });

	/** A leisure-register project keeps its structure and loses its counters. */
	const rough = $derived(precisionFor(natures) === 'window');

	const wide = new MediaQuery('(min-width: 640px)');
	/** How many layers are drawn at once. The trail keeps the rest reachable. */
	const layerCount = $derived(wide.current ? 2 : 1);

	const planFor = $derived(new Map(schedule.steps.map((p) => [p.stepId, p])));
	const stepById = $derived(new Map(steps.map((s) => [s.id, s])));
	const memberOf = (userId?: string) => members.find((m) => m.user.id === userId);
	const waitsOn = (s: ProjectStep) =>
		steps
			.filter((x) => s.dependsOn.includes(x.id) && x.status !== 'done')
			.map((x) => x.title)
			.join(', ');

	// ── Domain: everything visible, padded a day each side. ──────────────────
	const domain = $derived.by(() => {
		const dates: string[] = [refDate];
		for (const p of schedule.steps) {
			if (p.plannedStart) dates.push(p.plannedStart);
			if (p.plannedFinish) dates.push(p.plannedFinish);
		}
		if (targetDate) dates.push(targetDate);
		if (schedule.projectedFinish) dates.push(schedule.projectedFinish);
		if (schedule.finishP85) dates.push(schedule.finishP85);
		const sorted = dates.filter(Boolean).sort();
		const min = shiftDays(sorted[0], -1);
		const max = shiftDays(sorted[sorted.length - 1], 2);
		return { min, max, span: Math.max(dayDiff(min, max), 7) };
	});

	const bufferEnd = $derived(
		schedule.projectedFinish && schedule.bufferDays > 0
			? shiftDays(schedule.projectedFinish, Math.round(schedule.bufferDays))
			: null
	);

	// ── The open step, and the trail back out. ───────────────────────────────
	const openStep = $derived(openStepId ? (stepById.get(openStepId) ?? null) : null);
	// A step that vanished (deleted by a co-member, or filtered away) must not
	// strand the view on an empty layer.
	$effect(() => {
		if (openStepId && !stepById.has(openStepId)) openStepId = null;
	});

	/** The span a layer draws across. L0 the whole run, L1 the step's own days. */
	const stepSpan = (s: ProjectStep) => {
		const plan = planFor.get(s.id);
		const start = plan?.plannedStart ?? refDate;
		const end = plan?.plannedFinish ?? start;
		return { start, end, days: Math.max(1, dayDiff(start, end) + 1) };
	};

	// ── Geometry, as a share of the track. The track always fits the box, so
	//    there is one coordinate space and no scroll to keep in sync. ─────────
	const off = (iso: string) => Math.min(domain.span, Math.max(0, dayDiff(domain.min, iso)));
	const pct = (iso: string) => (off(iso) / domain.span) * 100;
	const widthPct = (from: string, to: string) =>
		Math.max((Math.max(dayDiff(from, to), 0) + 1) / domain.span, 0.01) * 100;

	/** Room one axis label needs before the next one may exist. */
	const TICK_PX = 62;
	const TICK_STEPS = [1, 2, 7, 14, 30, 60, 90, 180];
	function ticksFor(spanDays: number, widthPx: number, minISO: string) {
		const room = Math.max(2, Math.floor((widthPx || 320) / TICK_PX));
		const step = TICK_STEPS.find((s) => spanDays / s <= room) ?? TICK_STEPS[TICK_STEPS.length - 1];
		const out: { date: string; at: number }[] = [];
		for (let i = 0; i <= spanDays; i += step) {
			out.push({ date: shiftDays(minISO, i), at: (i / Math.max(spanDays, 1)) * 100 });
		}
		return out;
	}
	/** Measured width per layer, so axis density follows the real box. */
	let widths = $state<Record<string, number>>({});

	// ── Select mode: gather steps, then act on all of them at once. ──────────
	let selecting = $state(false);
	let batchBusy = $state(false);
	const selectedIds = new SvelteSet<string>();
	const selectedSteps = $derived(steps.filter((s) => selectedIds.has(s.id)));
	const canSelect = $derived(
		Boolean(onBreakMany || onMarkDoneMany || (onAssignMany && members.length > 1))
	);
	function toggleSelect(id: string) {
		if (selectedIds.has(id)) selectedIds.delete(id);
		else selectedIds.add(id);
	}
	function exitSelect() {
		selecting = false;
		selectedIds.clear();
	}
	async function runBatch(run: () => Promise<void> | void) {
		batchBusy = true;
		try {
			await run();
			exitSelect();
		} finally {
			batchBusy = false;
		}
	}

	// ── Who may steer a bar ──────────────────────────────────────────────────
	function canResize(s: ProjectStep): boolean {
		if (isOwner) return true;
		return meId != null && s.assignee === meId && (s.assigneeStatus ?? 'accepted') === 'accepted';
	}

	// ── Drag-to-resize: the bar's far edge declares new EFFORT; the engine
	//    recomputes the honest dates from it. ─────────────────────────────────
	let drag = $state<{
		stepId: string;
		startX: number;
		pxPerDay: number;
		base: number;
		ghost: number;
	} | null>(null);
	function ghostEffort(stepId: string, ghostDays: number, baseDays: number): number {
		const est = stepById.get(stepId)?.estimateMin ?? 60;
		const next = est + (ghostDays - baseDays) * dayCapacityMin;
		return Math.max(5, Math.round(next / 5) * 5);
	}
	function pxPerDayFrom(e: PointerEvent): number | null {
		const cell = (e.currentTarget as HTMLElement).closest('[data-track]');
		if (!cell) return null;
		return (cell as HTMLElement).clientWidth / domain.span;
	}
	function startResize(e: PointerEvent, s: ProjectStep, baseDays: number) {
		if (selecting || !onResizeEffort || !canResize(s)) return;
		const pxPerDay = pxPerDayFrom(e);
		if (!pxPerDay) return;
		e.stopPropagation();
		e.preventDefault();
		drag = { stepId: s.id, startX: e.clientX, pxPerDay, base: baseDays, ghost: baseDays };
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
	}
	function moveResize(e: PointerEvent) {
		if (!drag) return;
		const delta = Math.round((e.clientX - drag.startX) / drag.pxPerDay);
		drag = { ...drag, ghost: Math.max(1, drag.base + delta) };
	}
	async function endResize() {
		if (!drag) return;
		const { stepId, ghost, base } = drag;
		drag = null;
		if (ghost === base) return;
		const s = stepById.get(stepId);
		if (s) await onResizeEffort?.(s, ghostEffort(stepId, ghost, base));
	}

	// ── Drag-to-move: the start grip writes the step's not-before date. ──────
	let move = $state<{
		stepId: string;
		startX: number;
		pxPerDay: number;
		base: number;
		ghost: number;
	} | null>(null);
	function startMove(e: PointerEvent, s: ProjectStep, baseStart: number) {
		if (selecting || !onMoveStart || !canResize(s)) return;
		const pxPerDay = pxPerDayFrom(e);
		if (!pxPerDay) return;
		e.stopPropagation();
		e.preventDefault();
		move = { stepId: s.id, startX: e.clientX, pxPerDay, base: baseStart, ghost: baseStart };
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
	}
	function moveMove(e: PointerEvent) {
		if (!move) return;
		const delta = Math.round((e.clientX - move.startX) / move.pxPerDay);
		move = { ...move, ghost: Math.max(0, Math.min(domain.span - 1, move.base + delta)) };
	}
	async function endMove() {
		if (!move) return;
		const { stepId, ghost, base } = move;
		move = null;
		if (ghost === base) return;
		const s = stepById.get(stepId);
		if (s) await onMoveStart?.(s, shiftDays(domain.min, ghost));
	}

	// ── Per-day facts ────────────────────────────────────────────────────────
	const sessionMinutesOn = (plan: ProjectStepPlan | undefined, date: string): number =>
		plan?.sessions.find((x) => x.date === date)?.minutes ?? 0;
	/** How hot a day's cell reads: the share of the day's capacity it claims. */
	const dayLoad = (minutes: number) => Math.min(1, minutes / Math.max(dayCapacityMin, 1));
	const pinnedDatesIn = (s: ProjectStep, from: string, to: string): string[] =>
		Object.keys(s.dayBudgets ?? {}).filter((d) => d >= from && d <= to);
	const breakDatesIn = (s: ProjectStep, from: string, to: string): string[] => {
		const out = new SvelteSet<string>();
		for (const b of s.breaks ?? []) {
			const lo = b.from <= b.to ? b.from : b.to;
			const hi = b.from <= b.to ? b.to : b.from;
			for (let d = lo > from ? lo : from; d <= hi && d <= to; d = shiftDays(d, 1)) out.add(d);
		}
		return [...out];
	};
	/** The pinnable dates for a step: every EXISTING pin (so a pin is always
	 *  visible and clearable, wherever its date drifted), then the planned span
	 *  plus a week beyond, capped so a months-long step stays a list. */
	const budgetDates = (s: ProjectStep): string[] => {
		const span = stepSpan(s);
		const end = shiftDays(span.end, 7);
		const out = new SvelteSet<string>(Object.keys(s.dayBudgets ?? {}));
		for (let d = span.start; out.size < 30 && d <= end; d = shiftDays(d, 1)) out.add(d);
		return [...out].sort();
	};

	/** The pause pattern: the same stripe language as "blocked", but lighter —
	 *  the step isn't stuck, the person stepped away on purpose. */
	const BREAK_STRIPES =
		'background-image: repeating-linear-gradient(-45deg, transparent, transparent 3px, color-mix(in oklch, var(--color-foreground) 18%, transparent) 3px, color-mix(in oklch, var(--color-foreground) 18%, transparent) 5px);';
	const BLOCKED_STRIPES =
		'background-image: repeating-linear-gradient(45deg, transparent, transparent 4px, color-mix(in oklch, var(--color-muted-foreground) 25%, transparent) 4px, color-mix(in oklch, var(--color-muted-foreground) 25%, transparent) 6px);';

	const barStyleFor = (hue: string | null, blocked: boolean) =>
		`background:${memberTint(hue, 0.35, 0.28)}; border-color:${memberTint(hue, 1, 1)}; ${
			blocked ? BLOCKED_STRIPES : ''
		}`;

	/** The one honest sentence a step's assignment state deserves, said out loud
	 *  rather than parked in a hover-only `title=`. */
	function assignmentLine(s: ProjectStep): string {
		const ownerName = members.find((m) => m.role === 'owner')?.user.name ?? 'the owner';
		if (s.assignee && s.assigneeStatus === 'proposed') {
			return `Waiting for ${memberOf(s.assignee)?.user.name ?? 'them'} to pick this up. Until then it sits on ${ownerName}'s days.`;
		}
		if (s.assignee && s.assignee !== meId) {
			return `${memberOf(s.assignee)?.user.name ?? 'A teammate'}'s work. It lands on their days, not yours.`;
		}
		if (!s.assignee && members.length > 1) {
			return `Nobody has picked this up yet. It sits on ${ownerName}'s days until someone does.`;
		}
		return '';
	}

	/**
	 * Do this step's planned days land on MY calendar? Mirrors the placer: an
	 * accepted assignment is that person's; unassigned (and a merely PROPOSED
	 * hand-off) sits on the owner's days until someone says yes. A "see it on
	 * your day" link on a teammate's step would send you to a day that does not
	 * hold the block.
	 */
	function landsOnMyDays(s: ProjectStep): boolean {
		const accepted = s.assigneeStatus === 'proposed' ? null : (s.assignee ?? null);
		return accepted != null ? meId != null && accepted === meId : isOwner;
	}

	/** The short badges a step wears at L0 — only the ones that change what you
	 *  would do next. Everything else lives one layer down. */
	function badgesFor(s: ProjectStep): string[] {
		const plan = planFor.get(s.id);
		const out: string[] = [];
		if (s.status === 'done') return ['done'];
		if (plan?.blocked) out.push(`waits on ${waitsOn(s) || 'another step'}`);
		if (plan?.critical) out.push('no slack');
		else if ((plan?.slackDays ?? 0) >= 1) out.push(`${Math.round(plan!.slackDays!)}d of slack`);
		if (s.assigneeStatus === 'proposed') out.push('offered');
		if (!plan?.plannedStart || !plan?.plannedFinish) out.push('not scheduled yet');
		return out;
	}

	function descend(s: ProjectStep) {
		if (selecting) {
			toggleSelect(s.id);
			return;
		}
		openStepId = s.id;
	}
</script>

<!-- The bar/label menu: every action the old chart hid behind hover, on a real
     button that a finger can reach. -->
{#snippet stepMenu(s: ProjectStep)}
	{@const plan = planFor.get(s.id)}
	<DropdownMenu.Root>
		<DropdownMenu.Trigger
			class="flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
			aria-label="More for {s.title}"
		>
			<MoreHorizontal class="size-4" />
		</DropdownMenu.Trigger>
		<DropdownMenu.Content align="end" class="w-56">
			<DropdownMenu.Item onclick={() => (openStepId = s.id)}>
				<CalendarDays class="mr-1.5 size-3.5 text-muted-foreground" /> Open its days
			</DropdownMenu.Item>
			{#if plan?.blocked && isOwner && onUnchain}
				<DropdownMenu.Item onclick={() => onUnchain(s)}>It doesn't need to wait</DropdownMenu.Item>
			{/if}
			{#if canResize(s)}
				<DropdownMenu.Separator />
				{#if s.status === 'done'}
					{#if onReopen}
						<DropdownMenu.Item onclick={() => onReopen(s)}>
							<Undo2 class="mr-1.5 size-3.5 text-muted-foreground" /> Pick it back up
						</DropdownMenu.Item>
					{/if}
				{:else if onMarkDone}
					<DropdownMenu.Item onclick={() => onMarkDone(s)}>
						<Check class="mr-1.5 size-3.5 text-muted-foreground" /> Mark it done
					</DropdownMenu.Item>
				{/if}
				{#if onSetDeadline}
					<DropdownMenu.Item onclick={() => onSetDeadline(s)}>
						<CalendarDays class="mr-1.5 size-3.5 text-muted-foreground" />
						{s.targetDate ? `Finish by ${fmtDate(s.targetDate)}…` : 'Set a finish date…'}
					</DropdownMenu.Item>
				{/if}
				{#if onEditBreaks}
					<DropdownMenu.Item onclick={() => onEditBreaks(s)}>
						<Coffee class="mr-1.5 size-3.5 text-muted-foreground" />
						{s.breaks?.length ? 'Breaks…' : 'Take a break…'}
					</DropdownMenu.Item>
				{/if}
			{/if}
			{#if onAssign && members.length > 1}
				<DropdownMenu.Separator />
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
	</DropdownMenu.Root>
{/snippet}

{#snippet stepAvatar(m: ProjectMember, s: ProjectStep, cls: string)}
	<Avatar.Root
		class="pointer-events-none ring-1 {cls} {s.assigneeStatus === 'proposed' ? 'opacity-50' : ''}"
		style="--tw-ring-color: {memberColor(m.user.id)}"
	>
		{#if avatarUrls[m.user.id]}
			<Avatar.Image src={avatarUrls[m.user.id]} alt="" />
		{/if}
		<Avatar.Fallback class="text-[8px]">{initialsFromName(m.user.name)}</Avatar.Fallback>
	</Avatar.Root>
{/snippet}

<!-- The axis for a layer: gridlines behind, one collision-free label strip
     under. Density follows the measured box, so labels can never collide. -->
{#snippet axis(key: string, spanDays: number, minISO: string)}
	<div class="relative mt-1 h-4" aria-hidden="true">
		{#each ticksFor(spanDays, widths[key] ?? 0, minISO) as t (t.date)}
			<span
				class="absolute -translate-x-1/2 text-[10px] tabular-nums text-muted-foreground/70"
				style="left:{t.at}%"
			>
				{fmtDate(t.date)}
			</span>
		{/each}
	</div>
{/snippet}

<div class="flex flex-col gap-3">
	<!-- No breadcrumb here, deliberately.
	     It was a filled `secondary` Button reading "The whole run" sitting
	     directly above an <h3> reading "The whole run" — a control pointing at
	     where you already were, and the one solid pill in a surface built from
	     quiet groupings, which is why it read as belonging to a different app.
	     Descended it was no better: the L1 section header carries its own back
	     chevron and the step's title, so the trail restated both.
	     What is left is the one control that does something. -->
	{#if canSelect && !openStep}
		<div class="flex items-center gap-2">
			{#if selecting}
				<p class="min-w-0 flex-1 text-xs text-muted-foreground">
					Tap the steps you want, then choose what happens to them.
				</p>
			{/if}
			<Button
				variant={selecting ? 'secondary' : 'ghost'}
				size="sm"
				class="h-9 shrink-0 text-xs {selecting ? '' : 'ml-auto'}"
				onclick={() => (selecting ? exitSelect() : (selecting = true))}
			>
				{selecting ? 'Done' : 'Select'}
			</Button>
		</div>
	{/if}

	<!-- ── L0 · the whole run ────────────────────────────────────────────── -->
	{#if !openStep || layerCount > 1}
		<!-- A layer is a GROUPING, not a card: the timeline lives inside the
		     project card already, and a bordered box in there is the nested card
		     DESIGN.md rules out. Rhythm comes from the header and the spacing. -->
		<section class="rounded-xl bg-muted/20 p-3">
			<header class="mb-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
				<h3 class="text-sm font-medium">The whole run</h3>
				<span class="text-[11px] tabular-nums text-muted-foreground">
					{fmtDate(domain.min)} – {fmtDate(domain.max)}
				</span>
				{#if !rough && steps.length}
					<!-- Structure, not a score: how many steps there ARE, never a
					     ranked completion figure (WELLBEING_EVIDENCE §4.4). -->
					<span class="ml-auto text-[11px] text-muted-foreground">
						{steps.length === 1 ? '1 step' : `${steps.length} steps`}
					</span>
				{/if}
			</header>

			<!-- The markers, as readable chips instead of colliding inline labels. -->
			<div class="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
				<span class="flex items-center gap-1.5 text-muted-foreground">
					<span class="h-3 w-0 border-l border-dashed border-foreground/40"></span>
					today, {fmtDate(refDate)}
				</span>
				{#if targetDate}
					<span class="flex items-center gap-1.5 text-muted-foreground">
						<span class="h-3 w-0 border-l border-muted-foreground/60"></span>
						due {fmtDate(targetDate)}
					</span>
				{/if}
				{#if schedule.projectedFinish}
					<span class="flex items-center gap-1.5 text-primary">
						<span class="h-3 w-0 border-l border-primary/60"></span>
						lands ≈ {fmtDate(schedule.projectedFinish)}
					</span>
				{/if}
				{#if bufferEnd}
					<span class="flex items-center gap-1.5 text-muted-foreground">
						<span class="h-3 w-3 rounded-sm bg-muted"></span>
						buffer to {fmtDate(bufferEnd)}
					</span>
				{/if}
			</div>

			{#if !steps.length}
				<p class="px-1 py-6 text-center text-xs text-muted-foreground">
					Add a step or two and the run appears.
				</p>
			{:else}
				<div class="relative" bind:clientWidth={widths.run}>
					<!-- Gridlines + markers, behind every row. -->
					<div class="pointer-events-none absolute inset-0 z-0" aria-hidden="true">
						{#each ticksFor(domain.span, widths.run ?? 0, domain.min) as t (t.date)}
							<div class="absolute inset-y-0 border-l border-border/30" style="left:{t.at}%"></div>
						{/each}
						{#if bufferEnd && schedule.projectedFinish}
							<div
								class="absolute inset-y-0 bg-muted/50"
								style="left:{pct(schedule.projectedFinish)}%; width:{widthPct(
									schedule.projectedFinish,
									bufferEnd
								)}%"
							></div>
						{/if}
						<div
							class="absolute inset-y-0 border-l border-dashed border-foreground/40"
							style="left:{pct(refDate)}%"
						></div>
						{#if targetDate}
							<div
								class="absolute inset-y-0 border-l border-muted-foreground/60"
								style="left:{pct(targetDate)}%"
							></div>
						{/if}
						{#if schedule.projectedFinish}
							<div
								class="absolute inset-y-0 border-l border-primary/60"
								style="left:{pct(schedule.projectedFinish)}%"
							></div>
						{/if}
					</div>

					<ul class="relative z-10 space-y-1">
						{#each steps as s (s.id)}
							{@const plan = planFor.get(s.id)}
							{@const done = s.status === 'done'}
							{@const holder = memberOf(s.assignee)}
							{@const hue = holder ? holder.user.id : null}
							{@const scheduled = Boolean(plan?.plannedStart && plan?.plannedFinish)}
							{@const span = stepSpan(s)}
							{@const badges = badgesFor(s)}
							{@const picked = selectedIds.has(s.id)}
							<li
								class="relative rounded-lg px-1 py-1 transition-colors {picked
									? 'bg-primary/10 ring-1 ring-primary'
									: 'hover:bg-muted/30'}"
							>
								{#if selecting}
									<!-- In select mode the WHOLE ROW is the target.
									     Without this, the only thing that toggled a step was the
									     small title text: the bar is `aria-hidden` with no handler,
									     the menu is hidden and both grips are disabled, so the
									     large obvious thing to tap was inert and the instruction
									     "tap the steps you want" simply did not work where anyone
									     would try it. An overlay rather than a rewritten row so
									     there is ONE row structure, not a second one that can
									     drift; it sits above the inner controls, all of which are
									     already suppressed while selecting. -->
									<button
										type="button"
										class="absolute inset-0 z-10 rounded-lg"
										aria-label={s.title}
										aria-pressed={picked}
										onclick={() => toggleSelect(s.id)}
									></button>
								{/if}
								<!-- One structure at every width: the label reflows into its
								     own column from 640px instead of becoming a new layout. -->
								<div class="grid items-center gap-x-3 gap-y-1 sm:grid-cols-[minmax(0,13rem)_1fr]">
									<div class="flex min-w-0 items-center gap-1.5">
										{#if selecting}
											<!-- Presentational: the row overlay above is the control, so
											     a real checkbox here would be a second target inside it.
											     Its job is to say "these are selectable" before the first
											     tap, and which ones are picked after it — the row tint
											     alone is easy to miss on a small screen. -->
											<span
												class="flex size-4 shrink-0 items-center justify-center rounded border transition-colors {picked
													? 'border-primary bg-primary text-primary-foreground'
													: 'border-muted-foreground/40'}"
												aria-hidden="true"
											>
												{#if picked}<Check class="size-3" />{/if}
											</span>
										{/if}
										{#if holder}
											{@render stepAvatar(holder, s, 'size-5 shrink-0')}
										{/if}
										<button
											type="button"
											class="min-w-0 flex-1 text-left"
											{...selecting ? { tabindex: -1 } : {}}
											aria-label="{s.title}{scheduled
												? `, ${fmtDate(span.start)} to ${fmtDate(span.end)}`
												: ', not scheduled yet'}{holder
												? `, with ${holder.user.name}`
												: ''}{badges.length ? `, ${badges.join(', ')}` : ''}"
											aria-pressed={selecting ? picked : undefined}
											onclick={() => descend(s)}
										>
											<span
												class="block truncate text-xs font-medium {done
													? 'text-muted-foreground line-through'
													: ''}"
											>
												{s.title}
											</span>
											<span class="block truncate text-[10px] text-muted-foreground">
												<!-- The date range is its own ELEMENT so `first:` below
												     lands on it: a bare text node is not a first-child, and
												     the leading separator would go missing exactly when a
												     range precedes the badges. -->
												{#if scheduled}
													<span>{fmtDate(span.start)} – {fmtDate(span.end)}</span>
												{/if}
												{#each badges as b (b)}
													<span class="before:content-['·_'] first:before:content-['']">{b}</span>
												{/each}
											</span>
										</button>
										{#if !selecting}
											{@render stepMenu(s)}
										{/if}
									</div>

									<div class="relative h-7" data-track>
										{#if done}
											<div
												class="absolute top-1/2 h-1.5 w-3 -translate-y-1/2 rounded-full bg-muted-foreground/50"
												style="left:{plan?.plannedFinish ? pct(plan.plannedFinish) : pct(refDate)}%"
												aria-hidden="true"
											></div>
										{:else if scheduled}
											{@const ghost = drag?.stepId === s.id ? drag.ghost : null}
											{@const ghostStart = move?.stepId === s.id ? move.ghost : null}
											{@const startDay = off(span.start)}
											{@const barW = ghost
												? (ghost / domain.span) * 100
												: widthPct(span.start, span.end)}
											<div
												class="absolute inset-y-1 rounded-md border {plan?.critical
													? 'border-l-2'
													: ''} {plan?.blocked ? 'opacity-60' : ''} {ghost || ghostStart != null
													? 'ring-1 ring-primary/40'
													: ''}"
												style="left:{((ghostStart ?? startDay) / domain.span) *
													100}%; width:{barW}%; {barStyleFor(hue, plan?.blocked ?? false)}"
												aria-hidden="true"
											>
												{#if !rough && !ghost && ghostStart == null}
													<!-- Each planned day's cell reads hotter the more work
													     lands on it. Suppressed on a leisure-register
													     project: an ungated per-day load meter is the §4.1
													     harm; it is still one tap down. -->
													{#each plan?.sessions ?? [] as sess (sess.date)}
														<span
															class="pointer-events-none absolute inset-y-0"
															style="left:{((off(sess.date) - startDay) / span.days) *
																100}%; width:{(1 / span.days) * 100}%; background:{memberTint(
																hue,
																0.35 + 0.65 * dayLoad(sess.minutes),
																0.5
															)}"
														></span>
													{/each}
													{#each breakDatesIn(s, span.start, span.end) as bd (bd)}
														<span
															class="pointer-events-none absolute inset-y-0"
															style="left:{((off(bd) - startDay) / span.days) * 100}%; width:{(1 /
																span.days) *
																100}%; {BREAK_STRIPES}"
														></span>
													{/each}
													{#each pinnedDatesIn(s, span.start, span.end) as pd (pd)}
														<span
															class="pointer-events-none absolute top-0.5 size-1 -translate-x-1/2 rounded-full bg-foreground/70"
															style="left:{((off(pd) - startDay + 0.5) / span.days) * 100}%"
														></span>
													{/each}
												{/if}
											</div>
											{#if (plan?.slackDays ?? 0) >= 1 && !ghost}
												<div
													class="absolute inset-y-2.5 rounded-r-md border border-l-0 border-dashed border-muted-foreground/30"
													style="left:{pct(shiftDays(span.end, 1))}%; width:{(Math.round(
														plan!.slackDays!
													) /
														domain.span) *
														100}%"
													aria-hidden="true"
												></div>
											{/if}
											{#if onMoveStart && canResize(s) && !selecting}
												<!-- Grips are a pointer affordance, hidden on a phone: a
												     `touch-none` strip sitting on a vertically scrolling
												     page eats the scroll it lands under, and both moves
												     (not-before, effort) already have fields in the step
												     editor. Nothing is lost, it is just not a drag. -->
												<span
													class="absolute inset-y-0 hidden w-4 cursor-ew-resize touch-none items-center justify-center sm:flex"
													style="left:calc({((ghostStart ?? startDay) / domain.span) *
														100}% - 0.375rem)"
													aria-hidden="true"
													onpointerdown={(e) => startMove(e, s, startDay)}
													onpointermove={moveMove}
													onpointerup={endMove}
													onpointercancel={() => (move = null)}
												>
													<span class="h-3 w-1 rounded-full bg-foreground/30"></span>
												</span>
											{/if}
											{#if onResizeEffort && canResize(s) && !selecting}
												<span
													class="absolute inset-y-0 hidden w-4 cursor-ew-resize touch-none items-center justify-center sm:flex"
													style="left:calc({((ghostStart ?? startDay) / domain.span) *
														100}% + {barW}% - 0.375rem)"
													aria-hidden="true"
													onpointerdown={(e) => startResize(e, s, span.days)}
													onpointermove={moveResize}
													onpointerup={endResize}
													onpointercancel={() => (drag = null)}
												>
													<span class="h-3 w-1 rounded-full bg-foreground/30"></span>
												</span>
											{/if}
											{#if ghostStart != null && ghostStart !== startDay}
												<span
													class="absolute -top-3 left-0 z-20 rounded bg-popover px-1 text-[10px] whitespace-nowrap text-popover-foreground shadow-sm"
												>
													starts {fmtDate(shiftDays(domain.min, ghostStart))}
												</span>
											{/if}
											{#if ghost}
												<span
													class="absolute -top-3 right-0 z-20 rounded bg-popover px-1 text-[10px] whitespace-nowrap text-popover-foreground shadow-sm"
												>
													≈ {formatDuration(ghostEffort(s.id, ghost, span.days))} of work
												</span>
											{/if}
										{:else}
											<span
												class="absolute top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground"
											>
												not scheduled yet
											</span>
										{/if}
									</div>
								</div>
							</li>
						{/each}
					</ul>
				</div>
				{@render axis('run', domain.span, domain.min)}
			{/if}
		</section>
	{/if}

	<!-- ── L1 · inside a step ────────────────────────────────────────────── -->
	{#if openStep}
		{@const s = openStep}
		{@const plan = planFor.get(s.id)}
		{@const span = stepSpan(s)}
		{@const holder = memberOf(s.assignee)}
		{@const note = assignmentLine(s)}
		<section class="rounded-xl bg-muted/20 p-3">
			<header class="mb-2 flex items-center gap-2">
				<button
					type="button"
					class="-m-1.5 flex size-9 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground"
					aria-label="Back to the whole run"
					onclick={() => (openStepId = null)}
				>
					<ChevronLeft class="size-4" />
				</button>
				{#if holder}
					{@render stepAvatar(holder, s, 'size-5 shrink-0')}
				{/if}
				<h3 class="min-w-0 flex-1 truncate text-sm font-medium">{s.title}</h3>
				{@render stepMenu(s)}
			</header>

			<!-- The facts, said out loud. Every one of these used to be a hover-only
			     `title=`, which is dead on a touch screen. -->
			<div class="space-y-1 text-xs text-muted-foreground">
				{#if plan?.plannedStart && plan?.plannedFinish}
					<p>
						Planned {fmtDate(plan.plannedStart)} – {fmtDate(plan.plannedFinish)}{#if !rough}, about {formatDuration(
								Math.max(0, plan.effortMin - s.loggedMin)
							)} left{/if}.
					</p>
				{:else}
					<p>Not scheduled yet. It gets days once the ones before it have theirs.</p>
				{/if}
				{#if s.targetDate}
					<p>Finish by {fmtDate(s.targetDate)}.</p>
				{/if}
				{#if plan?.blocked}
					<p>
						Waits on <span class="font-medium text-foreground">{waitsOn(s) || 'another step'}</span
						>. Its days below stay reserved meanwhile.
						{#if isOwner && onUnchain}
							<button
								type="button"
								class="text-primary underline-offset-2 hover:underline"
								onclick={() => onUnchain(s)}
							>
								It doesn't need to wait
							</button>
						{/if}
					</p>
				{/if}
				{#if plan?.critical}
					<p>No slack. A slip here moves the finish.</p>
				{:else if (plan?.slackDays ?? 0) >= 1}
					<p>About {Math.round(plan!.slackDays!)} days of slack.</p>
				{/if}
				{#if note}<p>{note}</p>{/if}
				{#if s.breaks?.length}
					<p>
						On a break
						{#each s.breaks as b, i (i)}<span
								class="before:content-['·_'] first:before:content-['']"
								>{fmtDate(b.from)} – {fmtDate(b.to)}</span
							>{/each}.
					</p>
				{/if}
			</div>

			<!-- The days themselves: one row each, the minutes they hold, and one
			     tap to pin them or to see the day. -->
			<div class="mt-3">
				<div class="relative">
					<ul class="space-y-0.5">
						{#each budgetDates(s) as date (date)}
							{@const minutes = sessionMinutesOn(plan, date)}
							{@const pin = s.dayBudgets?.[date]}
							{@const paused = onBreak(s, date)}
							{@const isToday = date === refDate}
							{@const inSpan = date >= span.start && date <= span.end}
							<li>
								<button
									type="button"
									class="flex w-full items-center gap-2 rounded-md px-1.5 py-1.5 text-left transition-colors hover:bg-muted/40 {isToday
										? 'bg-primary/5'
										: ''}"
									onclick={() =>
										paused
											? onEditBreaks?.(s)
											: canResize(s) && onEditDayBudget
												? onEditDayBudget(s, date, minutes)
												: landsOnMyDays(s)
													? onOpenDay?.(date, s)
													: undefined}
								>
									<span
										class="w-24 shrink-0 text-[11px] tabular-nums {isToday
											? 'font-medium text-foreground'
											: 'text-muted-foreground'}"
									>
										{fmtDayFull(date)}
									</span>
									<span class="relative h-2.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
										{#if paused}
											<span class="absolute inset-0" style={BREAK_STRIPES}></span>
										{:else if minutes > 0 && !rough}
											<span
												class="absolute inset-y-0 left-0 rounded-full"
												style="width:{Math.max(4, dayLoad(minutes) * 100)}%; background:{memberTint(
													holder ? holder.user.id : null,
													0.9,
													0.85
												)}"
											></span>
										{:else if minutes > 0}
											<span
												class="absolute inset-y-0 left-0 w-full rounded-full"
												style="background:{memberTint(holder ? holder.user.id : null, 0.5, 0.5)}"
											></span>
										{/if}
									</span>
									<span class="shrink-0 text-[11px] tabular-nums text-muted-foreground">
										{#if paused}
											on a break
										{:else if pin === 0}
											rest day, pinned
										{:else if pin != null}
											{formatDuration(pin)}, pinned
										{:else if minutes && !rough}
											{formatDuration(minutes)}
										{:else if minutes}
											planned
										{:else if inSpan}
											free
										{:else}
											beyond the plan
										{/if}
									</span>
								</button>
								{#if minutes > 0 && onOpenDay && landsOnMyDays(s)}
									<div class="pl-[6.5rem]">
										<button
											type="button"
											class="text-[11px] text-primary underline-offset-2 hover:underline"
											onclick={() => onOpenDay(date, s)}
										>
											See it on your day
										</button>
									</div>
								{/if}
							</li>
						{/each}
					</ul>
				</div>
			</div>

			<!-- Every action, as a button. -->
			<div class="mt-3 flex flex-wrap gap-2">
				{#if canResize(s)}
					{#if s.status === 'done'}
						{#if onReopen}
							<Button variant="outline" size="sm" class="h-8 text-xs" onclick={() => onReopen(s)}>
								<Undo2 class="mr-1 size-3.5" /> Pick it back up
							</Button>
						{/if}
					{:else if onMarkDone}
						<Button variant="outline" size="sm" class="h-8 text-xs" onclick={() => onMarkDone(s)}>
							<Check class="mr-1 size-3.5" /> Mark it done
						</Button>
					{/if}
					{#if onSetDeadline}
						<Button
							variant="outline"
							size="sm"
							class="h-8 text-xs"
							onclick={() => onSetDeadline(s)}
						>
							<CalendarDays class="mr-1 size-3.5" />
							{s.targetDate ? 'Change the finish date' : 'Set a finish date'}
						</Button>
					{/if}
					{#if onEditBreaks}
						<Button variant="outline" size="sm" class="h-8 text-xs" onclick={() => onEditBreaks(s)}>
							<Coffee class="mr-1 size-3.5" />
							{s.breaks?.length ? 'Breaks' : 'Take a break'}
						</Button>
					{/if}
					{#if onEditDayBudget}
						<span class="flex items-center gap-1 text-[11px] text-muted-foreground">
							<Clock class="size-3.5" /> Tap a day above to set its minutes
						</span>
					{/if}
				{/if}
			</div>
		</section>
	{/if}

	{#if selecting && selectedSteps.length}
		<!-- One move for the whole selection. Padded clear of the system nav bar
		     and the floating pill, which used to render straight over it. -->
		<div
			class="sticky bottom-2 z-20 flex flex-wrap items-center gap-2 rounded-xl border bg-background/95 p-2 shadow-sm"
			style="margin-bottom: calc(var(--sysnav-inset-bottom, 0px) + var(--safe-area-inset-bottom, env(safe-area-inset-bottom)))"
		>
			<span class="px-1 text-xs text-muted-foreground">{selectedSteps.length} selected</span>
			{#if onBreakMany}
				<Button
					variant="outline"
					size="sm"
					class="h-8 text-xs"
					disabled={batchBusy}
					onclick={() => {
						onBreakMany?.(selectedSteps);
						exitSelect();
					}}
				>
					<Coffee class="mr-1 size-3.5" /> Take a break
				</Button>
			{/if}
			{#if onAssignMany && members.length > 1}
				<DropdownMenu.Root>
					<DropdownMenu.Trigger
						class="inline-flex h-8 items-center rounded-md border px-2.5 text-xs transition-colors hover:bg-muted/40 disabled:opacity-50"
						disabled={batchBusy}
					>
						Hand to…
					</DropdownMenu.Trigger>
					<DropdownMenu.Content align="start" class="w-44">
						{#each members as m (m.user.id)}
							<DropdownMenu.Item
								onclick={() => runBatch(() => onAssignMany?.(selectedSteps, m.user.id))}
							>
								<span class="mr-1.5 size-2 rounded-full" style="background:{memberColor(m.user.id)}"
								></span>
								{m.user.name}
							</DropdownMenu.Item>
						{/each}
						<DropdownMenu.Item onclick={() => runBatch(() => onAssignMany?.(selectedSteps, null))}>
							Nobody yet
						</DropdownMenu.Item>
					</DropdownMenu.Content>
				</DropdownMenu.Root>
			{/if}
			{#if onMarkDoneMany}
				<Button
					variant="outline"
					size="sm"
					class="h-8 text-xs"
					disabled={batchBusy}
					onclick={() => runBatch(() => onMarkDoneMany?.(selectedSteps))}
				>
					<Check class="mr-1 size-3.5" /> Mark done
				</Button>
			{/if}
			<Button
				variant="ghost"
				size="sm"
				class="ml-auto h-8 text-xs text-muted-foreground"
				disabled={batchBusy}
				onclick={exitSelect}
			>
				Cancel
			</Button>
		</div>
	{/if}

	{#if members.length > 1}
		<div class="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
			{#each members as m (m.user.id)}
				<span class="flex items-center gap-1.5">
					<span class="size-2.5 rounded-full" style="background:{memberColor(m.user.id)}"></span>
					{m.user.name}
				</span>
			{/each}
		</div>
	{/if}
</div>
