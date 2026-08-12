<script lang="ts">
	// The full day timeline — the your-day widget's detail PAGE. The host routes to it
	// (in place of the board), morphing from the tile via the shared `day-canvas` View
	// Transition name (only the timeline carries it; the donut/controls fade in). All
	// the heavy bits (energy curve, bedtime/melatonin/groggy guidance, the schedule
	// mutations + the EventEditor/EventDetails/OfferFreeTime modals) stay in the app
	// and arrive as the `DayView` view-model on ctx; this owns only the rendering. The
	// one-off wake control (was an app component) is inlined here and calls the view's
	// setWake/clearWake capabilities.
	//
	// The DAY is the hero: the timeline owns the first viewport. The donut + lens
	// legend + needs bars collapse into a tappable summary strip on phones and a
	// permanent right rail on wide screens; the three actions share one slim toolbar.
	import CycleDonut from '@pendi/ui/cycle-donut';
	import NeedsBars from '@pendi/ui/needs-bars';
	import DayTimeline from '@pendi/ui/day-timeline';
	import Notice from '@pendi/ui/notice';
	import { Button } from '@pendi/ui/button';
	import * as Popover from '@pendi/ui/popover';
	import { Input } from '@pendi/ui/input';
	import { roughReader, ROUGH_HINT } from '../../rough.js';
	import type { PlanBlock } from '@pendi/types';
	import {
		ChevronDown,
		ChevronLeft,
		ChevronRight,
		Clock,
		Hourglass,
		Layers,
		NotebookPen,
		Sparkles,
		Plus,
		Sunrise
	} from '@lucide/svelte';
	import type { WidgetDetailProps } from '../../types.js';

	let { ctx, onClose }: WidgetDetailProps = $props();

	const view = $derived(ctx.dayView);

	// Which block the timeline is focused on — set by "Up next" here, or by a
	// cross-surface request (the Wellbeing detail's "Show on timeline" bumps
	// dayView.focusRequest.n, and the app routes here).
	let focusedUid = $state<string | null>(null);
	let lastFocusN = 0;
	$effect(() => {
		const fr = view?.focusRequest;
		if (fr && fr.n !== lastFocusN) {
			lastFocusN = fr.n;
			focusedUid = fr.uid;
		}
	});

	// The phone summary strip: collapsed by default so the timeline keeps the
	// first viewport; one tap unfolds the donut/lenses/needs. The wide right
	// rail renders the same content permanently, so the strip hides on lg.
	let summaryOpen = $state(false);

	// Clashes the engine left alone because at least one side isn't Pendi's to
	// move. They ride down to the timeline (which marks the blocks involved) and
	// back up through `resolveConflict`, which opens the app's resolution sheet.
	// An EMPTY list is not a clean bill of health — it is also what a plan built
	// before the conflict pass existed looks like — so nothing here ever says
	// "no clashes"; it just says nothing.
	const conflicts = $derived(view?.conflicts ?? []);
	// The timeline's own two props, `conflicts` + `onResolveConflict(conflictId)`,
	// where the id is the `PlanConflict.id` verbatim. `conflicts` goes down
	// unconditionally: without a handler the timeline still draws each mark, just
	// read-only, and a host that hasn't wired the resolution surface should keep
	// that rather than lose the marks entirely.
	// The timeline marks DOUBLE-BOOKINGS only — a suspected duplicate is a
	// question about the feed, not about the day, so it gets no mark there. This
	// line is therefore the only way to reach one from the timeline surface, and
	// it counts every kind.
	const conflictLine = $derived.by(() => {
		if (conflicts.length === 1) {
			return conflicts[0].kind === 'suspected_duplicate'
				? 'One event looks like it arrived twice.'
				: 'Two things want the same stretch of this day.';
		}
		return conflicts.every((c) => c.kind === 'suspected_duplicate')
			? `${conflicts.length} events look like they arrived twice.`
			: `${conflicts.length} things on this day want a second look.`;
	});

	// "Up next" arrives pre-formatted from the app as a clock ("6:30 PM") plus a
	// countdown ("in 40 min"). Both are start times, and a start time ALONE is the
	// whole §4.2 harm, so a `window` block wears neither: the card says where in the
	// day it lives instead. Read over the SAME blocks the timeline below draws (and
	// with the same container clamp), so the card and the timeline agree to the
	// phrase.
	const say = $derived(roughReader(view?.blocks ?? []));
	const blockOfUid = (uid: string): PlanBlock | undefined =>
		view?.blocks.find((b) => b.uid === uid);

	const hoursish = (min: number): string => {
		const h = Math.round(min / 30) / 2;
		return h === Math.floor(h) ? `${h}h` : `${Math.floor(h)}½h`;
	};

	// One-off wake for this day — inlined (was wake-override-control.svelte), now
	// driven by the view's capabilities (which write + refetch + toast).
	let wakeOpen = $state(false);
	let wakeValue = $state('');
	let wakeBusy = $state(false);
	$effect(() => {
		if (wakeOpen) wakeValue = view?.wakeOverride ?? view?.standingWake ?? '07:00';
	});
	async function setWake() {
		if (!view || !wakeValue || wakeBusy) return;
		wakeBusy = true;
		try {
			await view.setWake(wakeValue);
			wakeOpen = false;
		} finally {
			wakeBusy = false;
		}
	}
	async function clearWake() {
		if (!view || wakeBusy) return;
		wakeBusy = true;
		try {
			await view.clearWake();
			wakeOpen = false;
		} finally {
			wakeBusy = false;
		}
	}
</script>

{#snippet daySummary(v: NonNullable<typeof view>)}
	{#if v.model}
		<CycleDonut
			segments={v.model.segments}
			ideal={v.model.ideal}
			lenses={v.model.lenses}
			centerTitle={v.relLabel}
			centerSub=""
			ariaLabel="How this day's 24 hours are shaped against your targets (the dashed inner ring)"
			class="mx-auto size-32"
		/>
		{@const dayLenses = v.model.lenses.filter((l) => l.minutes > 0)}
		{#if dayLenses.length}
			<ul class="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-0.5">
				{#each dayLenses as l (l.label)}
					<li class="flex items-center gap-1 text-[11px] text-muted-foreground">
						<span class="size-1.5 shrink-0 rounded-full" style="background: {l.color}"></span>
						<span>{l.name ?? l.label}</span>
						<span class="tabular-nums">{hoursish(l.minutes)}</span>
					</li>
				{/each}
			</ul>
		{/if}
		<div class="rounded-xl border p-3">
			<NeedsBars rows={v.model.needRows} />
		</div>
	{/if}
{/snippet}

{#if ctx.planLoading && !ctx.plan}
	<!-- A day switch in flight: never render another day's blocks as this one. -->
	<div class="flex min-h-[40vh] flex-col items-center justify-center gap-3">
		<div class="size-32 animate-pulse rounded-full bg-muted/60"></div>
		<p class="text-sm text-muted-foreground">Shaping your day…</p>
	</div>
{:else if view}
	{@const v = view}
	{@const dayLenses = v.model?.lenses.filter((l) => l.minutes > 0) ?? []}
	{@const topLens = dayLenses.reduce(
		(a, l) => (a && a.minutes >= l.minutes ? a : l),
		null as (typeof dayLenses)[number] | null
	)}
	<div class="lg:flex lg:items-start lg:gap-6">
		<div class="min-w-0 flex-1">
			<div class="mb-2 flex items-center gap-2 {onClose ? 'justify-between' : 'justify-end'}">
				<!-- No `onClose` = this timeline IS the page (Simple Today), with no
				     board behind it to return to, so the way back isn't drawn. The row
				     stays so the day-summary chip keeps its place. -->
				{#if onClose}
					{@const close = onClose}
					<Button variant="ghost" size="sm" class="-ml-2 gap-1.5" onclick={close}>
						<ChevronLeft class="size-4" /> Overview
					</Button>
				{/if}
				{#if v.model}
					<!-- The day's shape, one glance + one tap away (phones; the rail owns it wide). -->
					<button
						type="button"
						class="flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground lg:hidden"
						aria-label="Day summary"
						aria-expanded={summaryOpen}
						onclick={() => (summaryOpen = !summaryOpen)}
					>
						{#if topLens}
							<span class="size-1.5 shrink-0 rounded-full" style="background: {topLens.color}"
							></span>
							{hoursish(topLens.minutes)}
							{topLens.name ?? topLens.label}
						{:else}
							Day shape
						{/if}
						<ChevronDown class="size-3.5 transition-transform {summaryOpen ? 'rotate-180' : ''}" />
					</button>
				{/if}
			</div>

			{#if summaryOpen}
				<div class="mb-3 space-y-3 rounded-xl border p-3 lg:hidden">
					{@render daySummary(v)}
				</div>
			{/if}

			<!-- One slim toolbar: acting on the day never outranks seeing it.
			     WRAPS, because this row lives in a column that is narrower than the
			     viewport (the summary rail takes 240px of it from `lg`). Without
			     `flex-wrap` the controls simply overflowed the column and painted on
			     top of the rail — the wake pill, pushed out last by `ml-auto`, landed
			     under the donut and could not be clicked at all. Nothing here may
			     assume it gets the window's width. -->
			<div class="mb-2 flex flex-wrap items-center gap-1.5">
				<Button size="sm" class="gap-1.5" onclick={() => v.addEvent()}>
					<Plus class="size-4" /> Add event
				</Button>
				<Button size="sm" variant="ghost" class="gap-1.5" onclick={() => v.offerFreeTime()}>
					<Clock class="size-4" /><span class="hidden sm:inline">Free time</span>
					<span class="sr-only sm:hidden">Offer free time</span>
				</Button>
				<!-- AI is the optional fast path; "Add event" is the manual door. -->
				<Button size="sm" variant="ghost" class="gap-1.5" href={v.planDraftHref}>
					<Sparkles class="size-4" /><span class="hidden sm:inline">Ask Pendi</span>
					<span class="sr-only sm:hidden">Ask Pendi to plan</span>
				</Button>
				<!-- Only where the host offers it: on a board the day-digest widget owns
				     this door, and two doors to one surface on the same screen is clutter.
				     Where the timeline is the whole page, this is the ONLY door. -->
				{#if v.openJournal}
					{@const journal = v.openJournal}
					<Button size="sm" variant="ghost" class="gap-1.5" onclick={() => journal(v.date)}>
						<NotebookPen class="size-4" /><span class="hidden sm:inline">Journal</span>
						<span class="sr-only sm:hidden">Open this day's journal</span>
					</Button>
				{/if}
				<div class="ml-auto">
					<Popover.Root bind:open={wakeOpen}>
						<Popover.Trigger
							class="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground {v.wakeOverride
								? 'border-primary/40 text-foreground'
								: ''}"
							title="Set a one-off wake for this day"
						>
							<Sunrise class="size-3.5" />
							{v.wakeOverride ? `Woke ${v.wakeOverride}` : 'Set wake'}
						</Popover.Trigger>
						<Popover.Content class="w-64 space-y-2.5">
							<p class="text-xs text-muted-foreground">
								A one-off wake for this day. Pendi re-anchors the day's energy and bedtime from it.
							</p>
							<div class="flex items-center gap-2">
								<Input type="time" class="h-9" bind:value={wakeValue} />
								<Button size="sm" disabled={wakeBusy || !wakeValue} onclick={setWake}>Set</Button>
							</div>
							{#if v.wakeOverride}
								<Button
									variant="ghost"
									size="sm"
									class="w-full"
									disabled={wakeBusy}
									onclick={clearWake}
								>
									Clear, use my usual{v.standingWake ? ` (${v.standingWake})` : ''}
								</Button>
							{/if}
						</Popover.Content>
					</Popover.Root>
				</div>
			</div>

			{#if v.upNext}
				{@const next = v.upNext}
				{@const nextBlock = blockOfUid(next.uid)}
				{@const nextRough = !!nextBlock && say.isRough(nextBlock)}
				<!-- One slim line, with the math done: "in 40 min", not just a clock —
				     unless the block claims a window, which wears no clock at all. -->
				<button
					type="button"
					class="mb-2 flex w-full items-center gap-2 rounded-xl border px-3 py-2 text-left transition-colors hover:border-primary/40 hover:bg-muted/30"
					onclick={() => (focusedUid = next.uid)}
				>
					<span
						class="shrink-0 text-[10px] font-medium tracking-wide text-muted-foreground uppercase"
					>
						Up next{#if next.inLabel && !nextRough}&nbsp;· {next.inLabel}{/if}
					</span>
					<span class="min-w-0 flex-1 truncate text-sm font-medium">{next.title}</span>
					{#if nextRough && nextBlock}
						<span
							class="flex shrink-0 items-center gap-1 text-xs whitespace-nowrap text-muted-foreground"
						>
							<Hourglass class="size-3" />{say.label(nextBlock)}
							<span class="sr-only">, {ROUGH_HINT}</span>
						</span>
					{:else}
						<span class="shrink-0 text-xs text-muted-foreground tabular-nums"
							>{next.startLabel}</span
						>
					{/if}
					<ChevronRight class="size-4 shrink-0 text-muted-foreground" />
				</button>
			{/if}

			{#if conflicts.length && v.resolveConflict}
				{@const resolve = v.resolveConflict}
				<!-- Neutral, never alarming: the day still works, two things simply want
				     the same minutes and only the user can say which wins. -->
				<Notice variant="neutral" icon={Layers} class="mb-2 p-2.5">
					{#snippet actions()}
						<Button size="sm" variant="outline" onclick={() => resolve()}>Take a look</Button>
					{/snippet}
					<p class="leading-snug">{conflictLine}</p>
				</Notice>
			{/if}

			<!-- Only the timeline carries the morph name (matching the tile) so the morph has a
			     single source/target element; the summary/controls around it fade in. Dropped
			     without `onClose`: with no tile on screen there is nothing to morph from, and
			     a lone transition name would make the timeline animate against itself on every
			     day-step navigation. -->
			<div style={onClose ? 'view-transition-name: day-canvas' : undefined}>
				<DayTimeline
					{conflicts}
					onResolveConflict={view?.resolveConflict}
					blocks={v.blocks}
					energyCurve={v.energyCurve}
					date={v.date}
					wake={v.wake}
					sleep={v.sleep}
					sunrise={v.sunrise}
					sunset={v.sunset}
					weatherEvents={v.weatherEvents}
					melatonin={v.melatonin}
					groggy={v.groggy}
					recBedtime={v.recBedtime}
					cutoffs={v.cutoffs}
					recWake={v.recWake}
					recWakeHint={v.recWakeHint}
					hour12={v.hour12}
					now
					onEdit={v.editBlock}
					onMove={v.moveBlock}
					onResize={v.resizeBlock}
					onAdd={v.addEvent}
					onRemove={v.removeBlock}
					focusedUid={focusedUid ?? undefined}
				/>
			</div>
		</div>

		<!-- Wide screens: the timeline is the left hero column; the day's summary
		     lives in a permanent right rail instead of the strip. -->
		{#if v.model}
			<aside class="sticky top-4 hidden w-60 shrink-0 space-y-3 lg:block">
				{@render daySummary(v)}
			</aside>
		{/if}
	</div>
{:else}
	<div class="flex min-h-[40vh] items-center justify-center">
		<div class="size-32 animate-pulse rounded-full bg-muted/60"></div>
	</div>
{/if}
