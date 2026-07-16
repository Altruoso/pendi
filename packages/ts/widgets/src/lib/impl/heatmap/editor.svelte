<script lang="ts">
	// Retroactive (and future) count editor: a month calendar where every day is
	// tappable, so the user has COMPLETE control over the series — fix a miscount,
	// backfill days you forgot, or pre-log ahead. Edits go straight to the shared
	// tracker via `ctx.setTrackerCount` (optimistic + debounced in the store), so
	// every placement updates live. Cells tint by value (more = darker), matching
	// the widget. Read-only sources never open this (the widget gates on editable).
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import { Input } from '@pendi/ui/input';
	import { Button } from '@pendi/ui/button';
	import { cn } from '@pendi/ui/utils';
	import { ChevronLeft, ChevronRight, Minus, Plus } from '@lucide/svelte';
	import {
		monthGrid,
		parseISO,
		todayISO,
		stats,
		MONTH_LABELS,
		WEEKDAY_LABELS,
		type ISODate
	} from './cells.js';
	import { cellVisual, baseColor, type ShadeContext } from './palette.js';
	import type { WidgetContext } from '../../types.js';

	let {
		open = $bindable(false),
		ctx,
		trackerId,
		name,
		unit = '',
		colorKey,
		seedDate
	}: {
		open?: boolean;
		ctx: WidgetContext;
		trackerId: string;
		name: string;
		unit?: string;
		colorKey?: string;
		seedDate?: ISODate;
	} = $props();

	const today = todayISO();
	let year = $state(parseISO(today).getFullYear());
	let month = $state(parseISO(today).getMonth() + 1); // 1..12
	let selected = $state<ISODate>(today);

	// Seed the visible month + selection from the day the widget opened us on.
	let wasOpen = false;
	$effect(() => {
		if (open && !wasOpen) {
			const d = parseISO(seedDate ?? today);
			year = d.getFullYear();
			month = d.getMonth() + 1;
			selected = seedDate ?? today;
		}
		wasOpen = open;
	});

	const tracker = $derived(ctx.resolveTracker?.(trackerId));
	const counts = $derived(tracker?.data.counts ?? {});
	// Shade each day with the SAME helper the compact grid uses, so a day looks
	// identical in the widget and here (target ramp, or distribution tiers).
	const shade = $derived<ShadeContext>({
		hasTarget: typeof tracker?.target === 'number' && tracker.target > 0,
		target: tracker?.target ?? 0,
		dist: stats(Object.values(counts)),
		colorKey
	});
	const rows = $derived(monthGrid(year, month, 0));
	const selectedVal = $derived(counts[selected] ?? 0);
	const monthLabel = $derived(`${MONTH_LABELS[month - 1]} ${year}`);
	const isFuture = $derived(selected > today);

	function shift(delta: number) {
		let m = month - 1 + delta;
		let y = year;
		while (m < 0) {
			m += 12;
			y--;
		}
		while (m > 11) {
			m -= 12;
			y++;
		}
		month = m + 1;
		year = y;
	}

	function setVal(v: number) {
		const n = Math.max(0, Math.round(v));
		ctx.setTrackerCount?.(trackerId, selected, n);
	}
	function onInput(e: Event) {
		const raw = (e.currentTarget as HTMLInputElement).value;
		const n = raw === '' ? 0 : Number(raw);
		if (Number.isFinite(n)) setVal(n);
	}
	function label(iso: ISODate): string {
		const d = parseISO(iso);
		return `${MONTH_LABELS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
	}
</script>

<ResponsiveModal
	bind:open
	title="Edit {name}"
	description="Tap any day to set its count. Backfill days you missed or log ahead — every placement updates."
>
	<div class="space-y-4">
		<!-- Month nav -->
		<div class="flex items-center justify-between">
			<Button variant="ghost" size="icon" aria-label="Previous month" onclick={() => shift(-1)}>
				<ChevronLeft class="size-4" />
			</Button>
			<span class="font-display text-sm font-semibold">{monthLabel}</span>
			<Button variant="ghost" size="icon" aria-label="Next month" onclick={() => shift(1)}>
				<ChevronRight class="size-4" />
			</Button>
		</div>

		<!-- Calendar -->
		<div class="space-y-1">
			<div class="grid grid-cols-7 gap-1">
				{#each WEEKDAY_LABELS as w (w)}
					<span class="text-center text-[10px] font-medium text-muted-foreground">{w[0]}</span>
				{/each}
			</div>
			{#each rows as row, ri (ri)}
				<div class="grid grid-cols-7 gap-1">
					{#each row as iso, ci (ci)}
						{#if iso == null}
							<div></div>
						{:else}
							{@const v = counts[iso] ?? 0}
							{@const cv = cellVisual(v, shade)}
							{@const deep = cv.deep}
							{@const isToday = iso === today}
							{@const isSel = iso === selected}
							<button
								type="button"
								class={cn(
									'relative flex aspect-square items-center justify-center rounded-lg border text-xs transition-all',
									isSel ? 'border-foreground ring-1 ring-foreground' : 'border-transparent',
									iso > today ? 'opacity-70' : ''
								)}
								style="background: {cv.bg}"
								onclick={() => (selected = iso)}
								aria-label="{label(iso)}: {v} {unit}"
							>
								<span
									class={cn(
										'leading-none',
										deep ? 'text-background' : 'text-foreground',
										isToday && 'font-bold'
									)}
								>
									{parseISO(iso).getDate()}
								</span>
								{#if v > 0}
									<span
										class={cn(
											'absolute bottom-0.5 text-[8px] leading-none',
											deep ? 'text-background/80' : 'text-muted-foreground'
										)}
									>
										{v}
									</span>
								{/if}
							</button>
						{/if}
					{/each}
				</div>
			{/each}
		</div>

		<!-- Selected-day stepper -->
		<div class="flex items-center gap-3 rounded-xl border p-3">
			<div class="min-w-0 flex-1">
				<p class="truncate text-sm font-medium">{label(selected)}</p>
				<p class="text-[11px] text-muted-foreground">
					{isFuture ? 'A future day' : 'Set the count for this day'}
				</p>
			</div>
			<div class="flex items-center gap-1.5">
				<Button
					variant="outline"
					size="icon"
					class="size-8"
					aria-label="Decrease"
					disabled={selectedVal <= 0}
					onclick={() => setVal(selectedVal - 1)}
				>
					<Minus class="size-4" />
				</Button>
				<Input
					type="number"
					min="0"
					value={selectedVal}
					oninput={onInput}
					class="h-8 w-16 text-center"
					aria-label="Count for {label(selected)}"
				/>
				<Button
					variant="outline"
					size="icon"
					class="size-8"
					aria-label="Increase"
					style="border-color: color-mix(in srgb, {baseColor(colorKey)} 45%, transparent)"
					onclick={() => setVal(selectedVal + 1)}
				>
					<Plus class="size-4" />
				</Button>
			</div>
		</div>

		<div class="flex justify-end">
			<Button onclick={() => (open = false)}>Done</Button>
		</div>
	</div>
</ResponsiveModal>
