<script lang="ts">
	// The tree's environment editor — a settings dialog over the dashboard. Edits
	// ride on the placement config via onChange (the widget wires it to
	// dashboards.setConfig). Built-in presets here; Poly Haven downloads layer in
	// later. Every control is a plain form input, no AI involved.
	import * as Dialog from '@pendi/ui/dialog';
	import { Label } from '@pendi/ui/label';
	import { GlassWater } from '@lucide/svelte';
	import HydrationChart from '@pendi/ui/hydration-chart';
	import {
		SKY_PRESETS,
		GROUND_PRESETS,
		WATER_PER_TAP_MIN,
		WATER_PER_TAP_MAX,
		skyPreset,
		groundPreset
	} from '../tree-env.js';

	interface Props {
		open: boolean;
		sky: string | undefined;
		ground: string | undefined;
		/** The resolved current water-per-tap (config override or the tree default). */
		waterPerTap: number;
		onChange: (patch: { sky?: string; ground?: string; waterPerTap?: number }) => void;
		/** Per-day hydration (the real water the user drank) — chart + quick log.
		 *  Omitted when the host doesn't provide the hydration port. */
		hydrationHistory?: { date: string; ml: number }[];
		today?: string;
		goalMl?: number;
		cups?: number;
		goalCups?: number;
		onLogCup?: () => void;
	}
	let {
		open = $bindable(),
		sky,
		ground,
		waterPerTap,
		onChange,
		hydrationHistory,
		today,
		goalMl,
		cups = 0,
		goalCups = 0,
		onLogCup
	}: Props = $props();

	const currentSky = $derived(skyPreset(sky).id);
	const currentGround = $derived(groundPreset(ground).id);
</script>

<Dialog.Root bind:open>
	<Dialog.Content class="max-w-md">
		<Dialog.Header>
			<Dialog.Title>Tree environment</Dialog.Title>
			<Dialog.Description>Set the scene and how much each tap waters.</Dialog.Description>
		</Dialog.Header>

		<div class="space-y-5 py-1">
			<div class="space-y-2">
				<Label>Sky</Label>
				<div class="grid grid-cols-3 gap-2">
					{#each SKY_PRESETS as s (s.id)}
						<button
							type="button"
							onclick={() => onChange({ sky: s.id })}
							class="flex flex-col items-center gap-1 rounded-lg border p-1.5 text-xs transition-colors hover:bg-muted/50 {currentSky ===
							s.id
								? 'ring-2 ring-primary'
								: ''}"
						>
							<span
								class="h-8 w-full rounded"
								style="background: linear-gradient(to bottom, {s.top}, {s.bottom})"
							></span>
							<span class="text-muted-foreground">{s.name}</span>
						</button>
					{/each}
				</div>
			</div>

			<div class="space-y-2">
				<Label>Ground</Label>
				<div class="grid grid-cols-4 gap-2">
					{#each GROUND_PRESETS as g (g.id)}
						<button
							type="button"
							onclick={() => onChange({ ground: g.id })}
							class="flex flex-col items-center gap-1 rounded-lg border p-1.5 text-[11px] transition-colors hover:bg-muted/50 {currentGround ===
							g.id
								? 'ring-2 ring-primary'
								: ''}"
						>
							<span
								class="h-7 w-full rounded border {g.color ? '' : 'bg-muted'}"
								style={g.color ? `background:${g.color}` : ''}
							></span>
							<span class="text-muted-foreground">{g.name}</span>
						</button>
					{/each}
				</div>
			</div>

			<div class="space-y-2">
				<div class="flex items-center justify-between">
					<Label for="water-per-tap">Water per tap</Label>
					<span class="text-xs text-muted-foreground">{waterPerTap.toFixed(2)} yr</span>
				</div>
				<input
					id="water-per-tap"
					type="range"
					min={WATER_PER_TAP_MIN}
					max={WATER_PER_TAP_MAX}
					step="0.01"
					value={waterPerTap}
					oninput={(e) => onChange({ waterPerTap: Number(e.currentTarget.value) })}
					class="w-full accent-primary"
				/>
				<p class="text-[11px] text-muted-foreground">
					How many years of growth each tap adds. A bigger pour grows the tree faster.
				</p>
			</div>

			{#if hydrationHistory && today && goalMl != null && onLogCup}
				<div class="space-y-2 border-t pt-4">
					<div class="flex items-center justify-between">
						<Label class="flex items-center gap-1.5">
							<GlassWater class="size-4 text-sky-700" /> Water you drank
						</Label>
						<button
							type="button"
							onclick={onLogCup}
							class="rounded-full bg-sky-600 px-2.5 py-1 text-xs font-medium text-white transition-colors hover:bg-sky-700"
						>
							+ Cup
						</button>
					</div>
					<div class="h-24">
						<HydrationChart data={hydrationHistory} {today} {goalMl} />
					</div>
					<p class="text-[11px] text-muted-foreground">
						{cups} of {goalCups} cups today. Your real water grows alongside the tree; the line ends on
						today.
					</p>
				</div>
			{/if}
		</div>
	</Dialog.Content>
</Dialog.Root>
