<script lang="ts">
	// The tree's environment editor — a settings dialog over the dashboard. Edits
	// ride on the placement config via onChange (the widget wires it to
	// dashboards.setConfig). Built-in presets + free Poly Haven HDRI/PBR pulled in
	// on demand. Every control is a plain form input, no AI involved.
	import * as Dialog from '@pendi/ui/dialog';
	import { Label } from '@pendi/ui/label';
	import { GlassWater, ImageDown, X } from '@lucide/svelte';
	import HydrationChart from '@pendi/ui/hydration-chart';
	import TreeAssetBrowser from './tree-asset-browser.svelte';
	import { hdriUrl, textureUrls } from '../polyhaven.js';
	import {
		SKY_PRESETS,
		GROUND_PRESETS,
		WATER_PER_TAP_MIN,
		WATER_PER_TAP_MAX,
		skyPreset,
		groundPreset
	} from '../tree-env.js';

	type EnvPatch = {
		sky?: string;
		ground?: string;
		waterPerTap?: number;
		skyHdrUrl?: string | undefined;
		groundTexUrl?: string | undefined;
	};

	interface Props {
		open: boolean;
		sky: string | undefined;
		ground: string | undefined;
		/** The resolved current water-per-tap (config override or the tree default). */
		waterPerTap: number;
		/** Current Poly Haven picks (override the presets when set). */
		skyHdrUrl?: string;
		groundTexUrl?: string;
		onChange: (patch: EnvPatch) => void;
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
		skyHdrUrl,
		groundTexUrl,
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

	// Poly Haven browse + resolve. Picking an asset fetches its file URL (a sane
	// resolution) and stores it; the scene loads HDRI/PBR from there.
	let skyBrowse = $state(false);
	let groundBrowse = $state(false);
	let picking = $state<string | null>(null);

	async function pickSky(id: string) {
		picking = id;
		try {
			const url = await hdriUrl(id);
			if (url) onChange({ skyHdrUrl: url });
			skyBrowse = false;
		} finally {
			picking = null;
		}
	}
	async function pickGround(id: string) {
		picking = id;
		try {
			const t = await textureUrls(id);
			if (t.diffuse) {
				// A textured disc needs a disc — lift "None" to a neutral ground.
				onChange({
					groundTexUrl: t.diffuse,
					...(currentGround === 'none' ? { ground: 'grass' } : {})
				});
			}
			groundBrowse = false;
		} finally {
			picking = null;
		}
	}
</script>

<Dialog.Root bind:open>
	<Dialog.Content class="max-w-md">
		<Dialog.Header>
			<Dialog.Title>Tree environment</Dialog.Title>
			<Dialog.Description>Set the scene and how much each tap waters.</Dialog.Description>
		</Dialog.Header>

		<div class="space-y-5 py-1">
			<div class="space-y-2">
				<div class="flex items-center justify-between">
					<Label>Sky</Label>
					<button
						type="button"
						onclick={() => (skyBrowse = !skyBrowse)}
						class="flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
					>
						<ImageDown class="size-3.5" /> Poly Haven HDRI
					</button>
				</div>
				<div class="grid grid-cols-3 gap-2">
					{#each SKY_PRESETS as s (s.id)}
						<button
							type="button"
							onclick={() => onChange({ sky: s.id, skyHdrUrl: undefined })}
							class="flex flex-col items-center gap-1 rounded-lg border p-1.5 text-xs transition-colors hover:bg-muted/50 {currentSky ===
								s.id && !skyHdrUrl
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
				{#if skyHdrUrl}
					<div
						class="flex items-center justify-between rounded-md border bg-muted/40 px-2 py-1 text-[11px]"
					>
						<span class="flex items-center gap-1 text-muted-foreground">
							<ImageDown class="size-3.5" /> Custom HDRI in use
						</span>
						<button
							type="button"
							onclick={() => onChange({ skyHdrUrl: undefined })}
							class="flex items-center gap-0.5 text-muted-foreground hover:text-foreground"
						>
							<X class="size-3" /> Clear
						</button>
					</div>
				{/if}
				{#if skyBrowse}
					<TreeAssetBrowser type="hdris" onPick={pickSky} {picking} />
				{/if}
			</div>

			<div class="space-y-2">
				<div class="flex items-center justify-between">
					<Label>Ground</Label>
					<button
						type="button"
						onclick={() => (groundBrowse = !groundBrowse)}
						class="flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
					>
						<ImageDown class="size-3.5" /> Poly Haven texture
					</button>
				</div>
				<div class="grid grid-cols-4 gap-2">
					{#each GROUND_PRESETS as g (g.id)}
						<button
							type="button"
							onclick={() => onChange({ ground: g.id, groundTexUrl: undefined })}
							class="flex flex-col items-center gap-1 rounded-lg border p-1.5 text-[11px] transition-colors hover:bg-muted/50 {currentGround ===
								g.id && !groundTexUrl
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
				{#if groundTexUrl}
					<div
						class="flex items-center justify-between rounded-md border bg-muted/40 px-2 py-1 text-[11px]"
					>
						<span class="flex items-center gap-1 text-muted-foreground">
							<ImageDown class="size-3.5" /> Custom texture in use
						</span>
						<button
							type="button"
							onclick={() => onChange({ groundTexUrl: undefined })}
							class="flex items-center gap-0.5 text-muted-foreground hover:text-foreground"
						>
							<X class="size-3" /> Clear
						</button>
					</div>
				{/if}
				{#if groundBrowse}
					<TreeAssetBrowser type="textures" onPick={pickGround} {picking} />
				{/if}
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
