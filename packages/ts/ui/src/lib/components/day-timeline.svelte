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
		/** Highlight the block in progress when the date is today. */
		now?: boolean;
	} = $props();

	const startMinute = (iso: string): number => {
		const m = /T(\d{2}):(\d{2})/.exec(iso);
		return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
	};
	const fmt = (iso: string): string => {
		const m = /T(\d{2}):(\d{2})/.exec(iso);
		return m ? `${m[1]}:${m[2]}` : '';
	};

	const tz = getLocalTimeZone();
	const isToday = $derived(today(tz).toString() === date);
	const nowMin = $derived(isToday && showNow ? now(tz).hour * 60 + now(tz).minute : -1);

	// Shared vertical window so the energy rail lines up with the blocks.
	const win = $derived.by(() => {
		if (blocks.length === 0) return { start: 360, end: 1380 };
		const starts = blocks.map((b) => startMinute(b.start));
		const ends = blocks.map((b) => startMinute(b.end));
		return {
			start: Math.max(0, Math.min(...starts) - 30),
			end: Math.min(1440, Math.max(...ends) + 30)
		};
	});

	const currentId = $derived.by(() => {
		if (nowMin < 0) return null;
		const cur = blocks.find((b) => startMinute(b.start) <= nowMin && nowMin < startMinute(b.end));
		return cur?.id ?? null;
	});
</script>

{#if blocks.length === 0}
	<div class="border-border/70 rounded-xl border border-dashed p-8 text-center">
		<p class="text-muted-foreground text-sm">Your day is open.</p>
		<p class="mt-1 text-base font-medium">Let's shape something worth living.</p>
	</div>
{:else}
	<div class="flex gap-3">
		<!-- Energy rail (vertical, aligned to the same time window) -->
		<div class="relative w-9 shrink-0">
			<div class="bg-muted/40 absolute inset-0 rounded-full"></div>
			<EnergyCurve points={energyCurve} startMin={win.start} endMin={win.end} class="relative" />
		</div>

		<!-- Blocks, morning → night -->
		<ol class="flex-1 space-y-2.5">
			{#each blocks as block (block.id)}
				{@const Icon = KIND_ICON[block.kind]}
				<li
					class={cn(
						'bg-card rounded-xl border border-l-4 p-3.5 transition-colors',
						ENERGY_BORDER[block.energy],
						block.id === currentId && 'ring-primary ring-2 ring-inset'
					)}
				>
					<div class="flex items-center gap-2">
						<span
							class={cn(
								'flex size-7 items-center justify-center rounded-lg',
								KIND_CLASS[block.kind]
							)}
						>
							<Icon class="size-4" />
						</span>
						<span class="text-muted-foreground text-xs tabular-nums">
							{fmt(block.start)}
						</span>
						<h3 class="text-sm font-medium">{block.title}</h3>
						{#if block.interest}
							<span
								class="bg-muted text-muted-foreground ml-auto rounded-full px-2 py-0.5 text-[11px] capitalize"
							>
								{block.interest}
							</span>
						{/if}
					</div>
					<p class="text-foreground/75 mt-1.5 text-sm leading-relaxed">
						{block.recommendation}
					</p>
				</li>
			{/each}
		</ol>
	</div>
{/if}
