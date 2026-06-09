<script lang="ts">
	import type { PlanBlock, EnergyPoint } from '@pendi/types';
	import { now, today, getLocalTimeZone } from '@internationalized/date';
	import { Sunrise, Sunset, Eye, EyeClosed, ChevronUp, ChevronDown } from '@lucide/svelte';
	import { cn } from '$lib/utils.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import { KIND_CLASS, ENERGY_BORDER, KIND_ICON } from '$lib/internal/activity-style.js';
	import EnergyCurve from './energy-curve.svelte';

	let {
		blocks,
		energyCurve = [],
		date,
		wake,
		sleep,
		sunrise,
		sunset,
		now: showNow = false
	}: {
		blocks: PlanBlock[];
		energyCurve?: EnergyPoint[];
		/** ISO date (YYYY-MM-DD) this plan is for. */
		date: string;
		/** Wake time "HH:MM" — the day starts here; earlier hours are hidden. */
		wake?: string;
		/** Sleep time "HH:MM" — the day ends here; later hours are hidden. */
		sleep?: string;
		/** Predicted sunrise/sunset "HH:MM" for the day, marked on the timeline. */
		sunrise?: string;
		sunset?: string;
		/** Draw the current-time line when the date is today. */
		now?: boolean;
	} = $props();

	/** Reveal the hours before wake / after sleep (off by default). */
	let showEarly = $state(false);
	let showLate = $state(false);

	/** Vertical scale: how many pixels one minute of the day occupies. */
	const PX_PER_MIN = 1.5;
	const STEP = 15; // minutes between time markers

	const startMinute = (iso: string): number => {
		const m = /T(\d{2}):(\d{2})/.exec(iso);
		return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
	};
	const toMin = (hm: string | undefined): number | null => {
		const m = hm ? /^(\d{2}):(\d{2})$/.exec(hm) : null;
		return m ? Number(m[1]) * 60 + Number(m[2]) : null;
	};
	const hhmm = (min: number): string =>
		`${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

	const tz = getLocalTimeZone();
	const isToday = $derived(today(tz).toString() === date);
	const nowMin = $derived(isToday && showNow ? now(tz).hour * 60 + now(tz).minute : -1);

	const wakeMin = $derived(toMin(wake));
	const sleepMin = $derived(toMin(sleep));
	const sunriseMin = $derived(toMin(sunrise));
	const sunsetMin = $derived(toMin(sunset));

	const firstBlock = $derived(
		blocks.length ? Math.min(...blocks.map((b) => startMinute(b.start))) : 360
	);
	const lastBlock = $derived(
		blocks.length ? Math.max(...blocks.map((b) => startMinute(b.end))) : 1080
	);
	// Earliest / latest we *could* show (curve + blocks + sun times) if expanded.
	const dataStart = $derived.by(() => {
		const mins = [
			...energyCurve.map((p) => p.minutes),
			...blocks.map((b) => startMinute(b.start)),
			...(sunriseMin != null ? [sunriseMin] : [])
		];
		return mins.length ? Math.max(0, Math.min(...mins)) : 0;
	});
	const dataEnd = $derived.by(() => {
		const mins = [
			...energyCurve.map((p) => p.minutes),
			...blocks.map((b) => startMinute(b.end)),
			...(sunsetMin != null ? [sunsetMin] : []),
			...(sleepMin != null ? [sleepMin] : [])
		];
		return mins.length ? Math.min(1440, Math.max(...mins)) : 1080;
	});
	// Collapsed bounds: wake → sleep, never clipping a block.
	const collapsedLo = $derived(
		wakeMin != null ? Math.min(wakeMin, firstBlock) : Math.max(0, firstBlock - 30)
	);
	const collapsedHi = $derived(
		sleepMin != null ? Math.max(sleepMin, lastBlock) : Math.min(1440, lastBlock + 30)
	);
	// Offer a toggle only when expanding would actually reveal more.
	const canShowEarly = $derived(dataStart < collapsedLo);
	const canShowLate = $derived(dataEnd > collapsedHi);

	// Shared time window, snapped to the 15-minute grid so blocks, the curve and
	// the markers all line up.
	const win = $derived.by(() => {
		if (blocks.length === 0) return { start: 360, end: 1380 };
		const lo = showEarly ? dataStart : collapsedLo;
		const hi = showLate ? dataEnd : collapsedHi;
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

	// Sun (sunrise/sunset) and personal (wake/sleep) markers, within the window.
	type Mark = { min: number; Icon: typeof Sunrise; label: string; sun: boolean };
	const marks = $derived.by(() => {
		const all: Mark[] = [];
		if (sunriseMin != null)
			all.push({ min: sunriseMin, Icon: Sunrise, label: 'Sunrise', sun: true });
		if (wakeMin != null) all.push({ min: wakeMin, Icon: Eye, label: 'Wake', sun: false });
		if (sunsetMin != null) all.push({ min: sunsetMin, Icon: Sunset, label: 'Sunset', sun: true });
		if (sleepMin != null) all.push({ min: sleepMin, Icon: EyeClosed, label: 'Sleep', sun: false });
		return all.filter((m) => m.min >= win.start && m.min <= win.end);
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
	{#if canShowEarly}
		<div class="mb-2 flex justify-center">
			<Button
				variant="ghost"
				size="sm"
				class="h-7 gap-1.5 text-xs"
				onclick={() => (showEarly = !showEarly)}
			>
				{#if showEarly}
					<ChevronUp class="size-3.5" /> Hide early hours
				{:else}
					<ChevronDown class="size-3.5" /> Show early hours
				{/if}
			</Button>
		</div>
	{/if}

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

			<!-- Sunrise/sunset + wake/sleep markers across the curve and blocks. -->
			{#each marks as m (m.label)}
				{@const Icon = m.Icon}
				<div
					class={cn(
						'pointer-events-none absolute inset-x-0 z-[5] border-t border-dashed',
						m.sun ? 'border-amber-400/60' : 'border-foreground/30'
					)}
					style="top:{y(m.min)}px"
				>
					<span
						class={cn(
							'bg-background absolute -top-2.5 left-0 flex items-center gap-1 rounded px-1 text-[10px] font-medium',
							m.sun ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground'
						)}
					>
						<Icon class="size-3" />
						{m.label}
						{hhmm(m.min)}
					</span>
				</div>
			{/each}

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

	{#if canShowLate}
		<div class="mt-2 flex justify-center">
			<Button
				variant="ghost"
				size="sm"
				class="h-7 gap-1.5 text-xs"
				onclick={() => (showLate = !showLate)}
			>
				{#if showLate}
					<ChevronUp class="size-3.5" /> Hide late hours
				{:else}
					<ChevronDown class="size-3.5" /> Show late hours
				{/if}
			</Button>
		</div>
	{/if}
{/if}
