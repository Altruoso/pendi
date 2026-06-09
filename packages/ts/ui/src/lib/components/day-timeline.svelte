<script lang="ts">
	import type { PlanBlock, EnergyPoint } from '@pendi/types';
	import { now, today, getLocalTimeZone } from '@internationalized/date';
	import { cn } from '$lib/utils.js';
	import { KIND_CLASS, ENERGY_BORDER, KIND_ICON } from '$lib/internal/activity-style.js';
	import EnergyCurve from './energy-curve.svelte';

	let {
		blocks,
		energyCurve = [],
		date,
		now: showNow = false
	}: {
		blocks: PlanBlock[];
		energyCurve?: EnergyPoint[];
		/** ISO date (YYYY-MM-DD) this plan is for. */
		date: string;
		/** Draw the current-time line when the date is today. */
		now?: boolean;
	} = $props();

	/** Vertical scale: how many pixels one minute of the day occupies. */
	const PX_PER_MIN = 1.5;
	const STEP = 15; // minutes between time markers

	const startMinute = (iso: string): number => {
		const m = /T(\d{2}):(\d{2})/.exec(iso);
		return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
	};
	const hhmm = (min: number): string =>
		`${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

	const tz = getLocalTimeZone();
	const isToday = $derived(today(tz).toString() === date);
	const nowMin = $derived(isToday && showNow ? now(tz).hour * 60 + now(tz).minute : -1);

	// Shared time window, snapped to the 15-minute grid so blocks, the curve and
	// the markers all line up. Pad a little before/after the first/last block.
	const win = $derived.by(() => {
		if (blocks.length === 0) return { start: 360, end: 1380 };
		const starts = blocks.map((b) => startMinute(b.start));
		const ends = blocks.map((b) => startMinute(b.end));
		const lo = Math.max(0, Math.min(...starts) - 30);
		const hi = Math.min(1440, Math.max(...ends) + 30);
		return { start: Math.floor(lo / STEP) * STEP, end: Math.ceil(hi / STEP) * STEP };
	});

	const totalPx = $derived((win.end - win.start) * PX_PER_MIN);
	const y = (min: number): number => (min - win.start) * PX_PER_MIN;

	// One marker every 15 minutes; the ones on the hour read bolder.
	const ticks = $derived.by(() => {
		const out: { min: number; isHour: boolean }[] = [];
		for (let m = win.start; m <= win.end; m += STEP) out.push({ min: m, isHour: m % 60 === 0 });
		return out;
	});

	const currentId = $derived.by(() => {
		if (nowMin < 0) return null;
		const cur = blocks.find((b) => startMinute(b.start) <= nowMin && nowMin < startMinute(b.end));
		return cur?.id ?? null;
	});

	const showNowLine = $derived(nowMin >= win.start && nowMin <= win.end);
</script>

{#if blocks.length === 0}
	<div class="border-border/70 rounded-xl border border-dashed p-8 text-center">
		<p class="text-muted-foreground text-sm">Your day is open.</p>
		<p class="mt-1 text-base font-medium">Let's shape something worth living.</p>
	</div>
{:else}
	<div class="flex gap-2">
		<!-- Time axis: a marker every 15 minutes, labelled. -->
		<div class="relative w-11 shrink-0" style="height:{totalPx}px" aria-hidden="true">
			{#each ticks as t (t.min)}
				<span
					class={cn(
						'absolute right-1.5 -translate-y-1/2 text-[10px] tabular-nums',
						t.isHour ? 'text-muted-foreground font-medium' : 'text-muted-foreground/45'
					)}
					style="top:{y(t.min)}px"
				>
					{hhmm(t.min)}
				</span>
			{/each}
		</div>

		<!-- Energy rail + blocks share one grid and one now-line. -->
		<div class="relative flex flex-1 gap-2" style="height:{totalPx}px">
			<!-- 15-minute gridlines, spanning the curve and the blocks. -->
			<div class="pointer-events-none absolute inset-0" aria-hidden="true">
				{#each ticks as t (t.min)}
					<div
						class={cn(
							'absolute inset-x-0 border-t',
							t.isHour ? 'border-border/60' : 'border-border/25'
						)}
						style="top:{y(t.min)}px"
					></div>
				{/each}
			</div>

			<!-- Energy rail (vertical), mapped to the same window. -->
			<div class="relative w-9 shrink-0">
				<div class="bg-muted/40 absolute inset-y-0 inset-x-0 rounded-full"></div>
				<EnergyCurve
					points={energyCurve}
					startMin={win.start}
					endMin={win.end}
					class="relative h-full"
				/>
			</div>

			<!-- Blocks, positioned and sized by their actual time. -->
			<div class="relative flex-1">
				{#each blocks as block (block.id)}
					{@const Icon = KIND_ICON[block.kind]}
					{@const s = startMinute(block.start)}
					{@const e = startMinute(block.end)}
					<article
						class={cn(
							'bg-card absolute inset-x-0 overflow-hidden rounded-lg border border-l-4 px-3 py-2 transition-colors',
							ENERGY_BORDER[block.energy],
							block.id === currentId && 'ring-primary ring-2 ring-inset'
						)}
						style="top:{y(s)}px; height:{Math.max((e - s) * PX_PER_MIN - 4, 32)}px"
					>
						<div class="flex items-center gap-2">
							<span
								class={cn(
									'flex size-6 shrink-0 items-center justify-center rounded-md',
									KIND_CLASS[block.kind]
								)}
							>
								<Icon class="size-3.5" />
							</span>
							<span class="text-muted-foreground text-[11px] tabular-nums">
								{hhmm(s)}–{hhmm(e)}
							</span>
							<h3 class="truncate text-sm font-medium">{block.title}</h3>
							{#if block.interest}
								<span
									class="bg-muted text-muted-foreground ml-auto shrink-0 rounded-full px-2 py-0.5 text-[11px] capitalize"
								>
									{block.interest}
								</span>
							{/if}
						</div>
						<p class="text-foreground/75 mt-1 line-clamp-2 text-sm leading-snug">
							{block.recommendation}
						</p>
					</article>
				{/each}
			</div>

			<!-- Current time: a line across the curve and the blocks. -->
			{#if showNowLine}
				<div
					class="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-primary"
					style="top:{y(nowMin)}px"
					aria-label="Current time"
				>
					<span class="bg-primary absolute -top-[5px] -left-1 size-2 rounded-full"></span>
				</div>
			{/if}
		</div>
	</div>
{/if}
