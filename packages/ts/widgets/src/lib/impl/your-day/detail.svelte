<script lang="ts">
	// The full day timeline — the your-day widget's detail PAGE. The host routes to it
	// (in place of the board), morphing from the tile via the shared `day-canvas` View
	// Transition name (only the timeline carries it; the donut/controls fade in). All
	// the heavy bits (energy curve, bedtime/melatonin/groggy guidance, the schedule
	// mutations + the EventEditor/EventDetails/OfferFreeTime modals) stay in the app
	// and arrive as the `DayView` view-model on ctx; this owns only the rendering. The
	// one-off wake control (was an app component) is inlined here and calls the view's
	// setWake/clearWake capabilities.
	import CycleDonut from '@pendi/ui/cycle-donut';
	import NeedsBars from '@pendi/ui/needs-bars';
	import DayTimeline from '@pendi/ui/day-timeline';
	import { Button } from '@pendi/ui/button';
	import * as Popover from '@pendi/ui/popover';
	import { Input } from '@pendi/ui/input';
	import { ChevronLeft, ChevronRight, Clock, Sparkles, Plus, Sunrise } from '@lucide/svelte';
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

{#if ctx.planLoading && !ctx.plan}
	<!-- A day switch in flight: never render another day's blocks as this one. -->
	<div class="flex min-h-[40vh] flex-col items-center justify-center gap-3">
		<div class="size-32 animate-pulse rounded-full bg-muted/60"></div>
		<p class="text-sm text-muted-foreground">Shaping your day…</p>
	</div>
{:else if view}
	{@const v = view}
	<div class="mb-4 flex flex-col gap-4 sm:flex-row sm:items-start">
		<div class="flex shrink-0 flex-col items-stretch gap-3">
			<Button variant="ghost" size="sm" class="justify-start gap-1.5" onclick={onClose}>
				<ChevronLeft class="size-4" /> Overview
			</Button>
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
			{/if}
			<div class="flex w-full flex-col gap-2">
				<Button
					size="sm"
					variant="outline"
					class="justify-start gap-1.5"
					onclick={() => v.offerFreeTime()}
				>
					<Clock class="size-4" /> Offer free time
				</Button>
				<!-- AI is the optional fast path; "Add event" is the manual door. -->
				<Button size="sm" variant="outline" class="justify-start gap-1.5" href={v.planDraftHref}>
					<Sparkles class="size-4" /> Ask Pendi to plan
				</Button>
				<Button
					size="sm"
					variant="outline"
					class="justify-start gap-1.5"
					onclick={() => v.addEvent()}
				>
					<Plus class="size-4" /> Add event
				</Button>
			</div>
		</div>
		<div class="min-w-0 flex-1 space-y-3">
			{#if v.model}
				<div class="rounded-xl border p-3">
					<NeedsBars rows={v.model.needRows} />
				</div>
			{/if}
			{#if v.upNext}
				{@const next = v.upNext}
				<button
					type="button"
					class="flex w-full items-center gap-2 rounded-xl border p-3 text-left transition-colors hover:border-primary/40 hover:bg-muted/30"
					onclick={() => (focusedUid = next.uid)}
				>
					<span class="min-w-0 flex-1">
						<span
							class="block text-[10px] font-medium tracking-wide text-muted-foreground uppercase"
							>Up next</span
						>
						<span class="block truncate text-sm font-medium">{next.title}</span>
						<span class="block text-xs text-muted-foreground">{next.startLabel}</span>
					</span>
					<ChevronRight class="size-4 shrink-0 text-muted-foreground" />
				</button>
			{/if}
		</div>
	</div>

	<div class="mb-2 flex justify-end">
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
					<Button variant="ghost" size="sm" class="w-full" disabled={wakeBusy} onclick={clearWake}>
						Clear, use my usual{v.standingWake ? ` (${v.standingWake})` : ''}
					</Button>
				{/if}
			</Popover.Content>
		</Popover.Root>
	</div>

	<!-- Only the timeline carries the morph name (matching the tile) so the morph has a
	     single source/target element; the donut/controls above fade in around it. -->
	<div style="view-transition-name: day-canvas">
		<DayTimeline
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
			recWake={v.recWake}
			recWakeHint={v.recWakeHint}
			hour12={v.hour12}
			placeLabels={v.placeLabels}
			now
			onEdit={v.editBlock}
			onMove={v.moveBlock}
			onResize={v.resizeBlock}
			onAdd={v.addEvent}
			onRemove={v.removeBlock}
			focusedUid={focusedUid ?? undefined}
		/>
	</div>
{:else}
	<div class="flex min-h-[40vh] items-center justify-center">
		<div class="size-32 animate-pulse rounded-full bg-muted/60"></div>
	</div>
{/if}
