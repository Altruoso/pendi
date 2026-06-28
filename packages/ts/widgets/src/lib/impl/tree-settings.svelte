<script lang="ts">
	// The tree's environment editor — a settings dialog over the dashboard. Edits
	// ride on the placement config via onChange (the widget wires it to
	// dashboards.setConfig). Built-in presets + free Poly Haven HDRI/PBR pulled in
	// on demand. Every control is a plain form input, no AI involved.
	import * as Dialog from '@pendi/ui/dialog';
	import * as Collapsible from '@pendi/ui/collapsible';
	import { Label } from '@pendi/ui/label';
	import { ChevronDown, ImageDown, X } from '@lucide/svelte';
	import TallyChart from '@pendi/ui/tally-chart';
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
	import { TRACKER_SYMBOLS, TRACKER_COLORS, type TrackerConfig } from '../tree-tracker.js';

	type EnvPatch = {
		sky?: string;
		ground?: string;
		waterPerTap?: number;
		skyHdrUrl?: string | undefined;
		groundTexUrl?: string | undefined;
		tracker?: Partial<TrackerConfig>;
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
		/** What this tree counts (resolved) + its recent counts for the preview. */
		tracker: TrackerConfig;
		tallyHistory?: { date: string; value: number }[];
		today?: string;
		todayCount?: number;
		onLog?: () => void;
	}
	let {
		open = $bindable(),
		sky,
		ground,
		waterPerTap,
		skyHdrUrl,
		groundTexUrl,
		onChange,
		tracker,
		tallyHistory = [],
		today,
		todayCount = 0,
		onLog
	}: Props = $props();

	const currentSky = $derived(skyPreset(sky).id);
	const currentGround = $derived(groundPreset(ground).id);

	// Edit one field of the tracker — spread the resolved current tracker so the
	// stored object is always complete (no partial gaps after the first edit).
	function setTracker(patch: Partial<TrackerConfig>) {
		onChange({ tracker: { ...tracker, ...patch } });
	}

	// The dialog is grouped into collapsible sections (like the Life tab) so it
	// never opens on a wall of controls. Tracking — the thing you reconfigure most
	// — starts open; the scene and growth knobs are a tap away.
	let sceneOpen = $state(false);
	let growthOpen = $state(false);
	let trackOpen = $state(true);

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
	<Dialog.Content class="max-h-[85vh] max-w-md overflow-y-auto">
		<Dialog.Header>
			<Dialog.Title>Tree settings</Dialog.Title>
			<Dialog.Description
				>The scene, the growth per tap, and what this tree counts.</Dialog.Description
			>
		</Dialog.Header>

		<div class="-mt-1 divide-y divide-border/60">
			{#snippet trigger(title: string, hint: string, isOpen: boolean)}
				<ChevronDown
					class="size-4 shrink-0 text-muted-foreground transition-transform duration-200 {isOpen
						? ''
						: '-rotate-90'}"
				/>
				<span class="font-medium">{title}</span>
				<span class="truncate text-xs text-muted-foreground">{hint}</span>
			{/snippet}

			<!-- Scene: sky + ground -->
			<Collapsible.Root bind:open={sceneOpen} class="py-1.5">
				<Collapsible.Trigger class="flex w-full items-center gap-2 py-2 text-left">
					{@render trigger('Scene', 'Sky and ground', sceneOpen)}
				</Collapsible.Trigger>
				<Collapsible.Content class="space-y-4 pt-1 pb-2">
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
				</Collapsible.Content>
			</Collapsible.Root>

			<!-- Growth: years added per water tap -->
			<Collapsible.Root bind:open={growthOpen} class="py-1.5">
				<Collapsible.Trigger class="flex w-full items-center gap-2 py-2 text-left">
					{@render trigger('Growth', `${waterPerTap.toFixed(2)} yr per tap`, growthOpen)}
				</Collapsible.Trigger>
				<Collapsible.Content class="pt-1 pb-2">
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
				</Collapsible.Content>
			</Collapsible.Root>

			<!-- Tracking: what watering counts -->
			<Collapsible.Root bind:open={trackOpen} class="py-1.5">
				<div class="flex items-center justify-between gap-2">
					<Collapsible.Trigger class="flex min-w-0 flex-1 items-center gap-2 py-2 text-left">
						{@render trigger("What you're tracking", tracker.label, trackOpen)}
					</Collapsible.Trigger>
					{#if onLog}
						<button
							type="button"
							onclick={onLog}
							class="shrink-0 rounded-full px-2.5 py-1 text-xs font-medium text-white transition-opacity hover:opacity-90"
							style="background: {tracker.color}"
						>
							+1
						</button>
					{/if}
				</div>
				<Collapsible.Content class="space-y-3 pt-1 pb-1">
					<input
						type="text"
						value={tracker.label}
						oninput={(e) => setTracker({ label: e.currentTarget.value })}
						placeholder="e.g. Times I stood up"
						class="w-full rounded-md border bg-background px-2 py-1.5 text-sm"
					/>

					<div class="flex gap-2">
						<label class="flex-1 space-y-1">
							<span class="text-[11px] text-muted-foreground">Counted in</span>
							<input
								type="text"
								value={tracker.unit}
								oninput={(e) => setTracker({ unit: e.currentTarget.value })}
								placeholder="times"
								class="w-full rounded-md border bg-background px-2 py-1 text-xs"
							/>
						</label>
						<label class="w-24 space-y-1">
							<span class="text-[11px] text-muted-foreground">Daily goal</span>
							<input
								type="number"
								min="1"
								value={tracker.goal}
								oninput={(e) =>
									setTracker({ goal: Math.max(1, Number(e.currentTarget.value) || 1) })}
								class="w-full rounded-md border bg-background px-2 py-1 text-xs"
							/>
						</label>
					</div>

					<div class="space-y-1">
						<span class="text-[11px] text-muted-foreground">Symbol</span>
						<div class="flex items-center gap-1.5">
							<input
								type="text"
								value={tracker.symbol}
								maxlength="4"
								oninput={(e) => setTracker({ symbol: e.currentTarget.value })}
								class="w-11 rounded-md border bg-background px-1 py-1 text-center text-base"
								aria-label="Custom symbol"
							/>
							<div class="flex flex-wrap gap-1">
								{#each TRACKER_SYMBOLS as s (s)}
									<button
										type="button"
										onclick={() => setTracker({ symbol: s })}
										class="grid size-7 place-items-center rounded-md border text-base transition-colors hover:bg-muted/50 {tracker.symbol ===
										s
											? 'ring-2 ring-primary'
											: ''}"
									>
										{s}
									</button>
								{/each}
							</div>
						</div>
					</div>

					<div class="space-y-1">
						<span class="text-[11px] text-muted-foreground">Accent colour</span>
						<div class="flex flex-wrap items-center gap-1">
							{#each TRACKER_COLORS as c (c)}
								<button
									type="button"
									onclick={() => setTracker({ color: c })}
									class="size-6 rounded-full border {tracker.color === c
										? 'ring-2 ring-primary ring-offset-1'
										: ''}"
									style="background: {c}"
									aria-label="Accent {c}"
								></button>
							{/each}
							<input
								type="color"
								value={tracker.color}
								oninput={(e) => setTracker({ color: e.currentTarget.value })}
								class="size-6 cursor-pointer rounded border bg-transparent"
								aria-label="Custom accent colour"
							/>
						</div>
					</div>

					<div class="space-y-1">
						<span class="text-[11px] text-muted-foreground">Graph colour</span>
						<div class="flex flex-wrap items-center gap-1">
							{#each TRACKER_COLORS as c (c)}
								<button
									type="button"
									onclick={() => setTracker({ graphColor: c })}
									class="size-6 rounded-full border {tracker.graphColor === c
										? 'ring-2 ring-primary ring-offset-1'
										: ''}"
									style="background: {c}"
									aria-label="Graph {c}"
								></button>
							{/each}
							<input
								type="color"
								value={tracker.graphColor}
								oninput={(e) => setTracker({ graphColor: e.currentTarget.value })}
								class="size-6 cursor-pointer rounded border bg-transparent"
								aria-label="Custom graph colour"
							/>
						</div>
					</div>

					{#if today}
						<div class="h-24">
							<TallyChart
								data={tallyHistory}
								{today}
								goal={tracker.goal}
								color={tracker.graphColor}
							/>
						</div>
						<p class="text-[11px] text-muted-foreground">
							{todayCount} of {tracker.goal}
							{tracker.unit} today. Watering the tree adds 1; the line ends on today.
						</p>
					{/if}
				</Collapsible.Content>
			</Collapsible.Root>
		</div>
	</Dialog.Content>
</Dialog.Root>
