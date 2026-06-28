<script lang="ts">
	// The Tree widget — renders a saved 3D tree from the user's library as baked
	// geometry (no wasm here; generation happens in the isolated Tree Studio). The
	// tile itself is interactive: drag/pinch to orbit, tap to water (advance growth
	// to the next pre-baked stage, up to the cap). An eye button opens a fullscreen
	// view (orbit + keyboard) with a back button. The chosen tree id + waters live
	// in this placement's config; the app resolves the id to a baked-geometry blob
	// via ctx.resolveTree and fetches the bytes via ctx.fetchAsset (which the native
	// shell routes through a CORS-bypassing transport). THREE + Threlte are
	// code-split (dynamic import) so they never weigh on first load.
	import type { WidgetProps, ResolvedTree, TreeWidgetConfig } from '../types.js';
	import type { BakedTree, BakedStage, PresetMeta } from '@pendi/florasynth';
	import {
		TreePine,
		Droplets,
		Sprout,
		Eye,
		ArrowLeft,
		Settings2,
		GlassWater
	} from '@lucide/svelte';
	import { Button } from '@pendi/ui/button';
	import HydrationChart from '@pendi/ui/hydration-chart';
	import { onMount } from 'svelte';
	import TreeSettings from './tree-settings.svelte';

	let { ctx, editing, onConfigure, onConfigChange }: WidgetProps = $props();

	// Where the app serves bark/foliage textures (same-origin, non-isolated).
	const TEX_BASE = '/florasynth/textures/';

	const cfg = $derived(ctx.config as TreeWidgetConfig);
	const treeId = $derived(typeof cfg.treeItemId === 'string' ? cfg.treeItemId : null);
	const resolved = $derived<ResolvedTree | null | undefined>(
		treeId ? ctx.resolveTree?.(treeId) : null
	);
	const waters = $derived(Math.max(0, Math.round(cfg.waters ?? 0)));

	// Loaded lazily so a board without a tree never pulls THREE/Threlte.
	let lib = $state<typeof import('@pendi/florasynth') | null>(null);
	let TreeView = $state<typeof import('./tree-view.svelte').default | null>(null);
	let baked = $state<BakedTree | null>(null);
	let bakedUrl: string | null = null;
	let loading = $state(false);
	let fullscreen = $state(false);
	let settingsOpen = $state(false);
	let watered = $state(false);
	let atCap = $state(false);
	let rainKey = $state(0); // ticks up per watering to trigger the rain burst

	// Tap-to-water advances a continuous age (start + waters × perTap, capped); the
	// baked geometry is a set of keyframes, so we render the nearest keyframe ≤ age.
	const startYears = $derived(resolved?.treeSpec.startYears ?? 1);
	const capYears = $derived(Math.max(startYears, resolved?.treeSpec.growthCapYears ?? startYears));
	const perTap = $derived(
		Math.max(0.01, cfg.waterPerTap ?? resolved?.treeSpec.growthPerTapYears ?? 0.25)
	);
	const age = $derived(Math.min(capYears, startYears + waters * perTap));
	const fullGrown = $derived(age >= capYears - 1e-6);
	const stageIndex = $derived.by(() => {
		if (!baked) return 0;
		let idx = 0;
		for (let i = 0; i < baked.stages.length; i++) {
			if (baked.stages[i].years <= age) idx = i;
			else break;
		}
		return idx;
	});
	const currentStage = $derived<BakedStage | null>(
		baked ? baked.stages[Math.min(stageIndex, baked.stages.length - 1)] : null
	);
	const preset = $derived<PresetMeta | null>(
		lib && resolved ? lib.presetOr(resolved.treeSpec.presetId) : null
	);

	// Fetch + decode the baked blob whenever the resolved tree changes, and pull in
	// the renderer the first time a tree is present.
	$effect(() => {
		const r = resolved;
		if (!r) return;
		void load(r);
		if (!TreeView) void import('./tree-view.svelte').then((m) => (TreeView = m.default));
	});

	async function load(r: ResolvedTree) {
		lib ??= await import('@pendi/florasynth');
		if (bakedUrl === r.url) return;
		loading = true;
		try {
			// ctx.fetchAsset lets the native shell read the cross-origin blob through
			// a CORS-bypassing transport; the WebView's own fetch can't.
			const buf = ctx.fetchAsset
				? await ctx.fetchAsset(r.url)
				: await (await fetch(r.url)).arrayBuffer();
			baked = lib.decodeBakedTree(buf);
			bakedUrl = r.url;
		} catch (e) {
			console.warn('Tree blob failed to load', e);
			baked = null;
		} finally {
			loading = false;
		}
	}

	function water() {
		if (!baked) return;
		rainKey++; // rain on every watering gesture, grown or not
		logCup(); // watering the tree is a cup of water you drank — log it too
		if (fullGrown) {
			pulse(true); // already mature — gentle acknowledgement
			return;
		}
		onConfigChange?.({ waters: waters + 1 });
		pulse(false);
	}

	// Per-day water the user actually drank — a separate metric from tree growth.
	// `add` writes to the viewed day's running total and the trend re-plots.
	const hyd = $derived(ctx.hydration);
	const cups = $derived(hyd ? Math.round(hyd.todayMl / hyd.cupMl) : 0);
	const goalCups = $derived(hyd ? Math.max(1, Math.round(hyd.goalMl / hyd.cupMl)) : 0);
	function logCup() {
		hyd?.add(hyd.cupMl);
	}

	let pulseTimer: ReturnType<typeof setTimeout>;
	function pulse(cap: boolean) {
		watered = true;
		atCap = cap;
		clearTimeout(pulseTimer);
		pulseTimer = setTimeout(() => (watered = false), cap ? 500 : 800);
	}

	// Close the fullscreen view on Escape.
	$effect(() => {
		if (!fullscreen) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') fullscreen = false;
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	});

	// Render the fullscreen overlay at <body>, so a board/gridstack transform on an
	// ancestor can't trap `position: fixed` inside the grid cell.
	function portal(node: HTMLElement) {
		document.body.appendChild(node);
		return { destroy: () => node.remove() };
	}

	onMount(() => () => clearTimeout(pulseTimer));
</script>

<div
	class="relative size-full overflow-hidden rounded-xl border bg-gradient-to-b from-sky-300 via-sky-100 to-emerald-100"
>
	{#if !treeId}
		<button
			type="button"
			class="flex size-full flex-col items-center justify-center gap-2 p-3 text-center text-muted-foreground transition-colors hover:bg-muted/40 disabled:cursor-default disabled:hover:bg-transparent"
			onclick={onConfigure}
			disabled={!onConfigure}
		>
			<Sprout class="size-6" />
			<span class="text-xs font-medium">Plant a tree</span>
		</button>
	{:else if resolved === null}
		<button
			type="button"
			class="flex size-full flex-col items-center justify-center gap-2 p-3 text-center text-muted-foreground transition-colors hover:bg-muted/40 disabled:cursor-default disabled:hover:bg-transparent"
			onclick={onConfigure}
			disabled={!onConfigure}
		>
			<TreePine class="size-6" />
			<span class="text-xs">That tree is gone. Pick another.</span>
		</button>
	{:else}
		<!-- The tree: drag/pinch to orbit, tap to water. Edit mode hands taps to the
		     board (no controls), and the open fullscreen owns the camera instead. -->
		{#if currentStage && preset && resolved && TreeView}
			{@const Comp = TreeView}
			<Comp
				stage={currentStage}
				spec={resolved.treeSpec}
				{preset}
				textureBaseUrl={TEX_BASE}
				interactive={!editing && !fullscreen}
				onTap={!editing && !fullscreen ? water : undefined}
				{rainKey}
				sky={cfg.sky}
				ground={cfg.ground}
				skyHdrUrl={cfg.skyHdrUrl}
				groundTexUrl={cfg.groundTexUrl}
			/>
		{/if}

		{#if (resolved === undefined || loading || !TreeView) && !baked}
			<div class="absolute inset-0 animate-pulse bg-muted/40"></div>
		{/if}

		{#if baked}
			<!-- The day's water-intake trend, centred on today, as a soft bottom strip. -->
			{#if hyd}
				<div class="pointer-events-none absolute inset-x-0 bottom-0 h-9">
					<HydrationChart
						data={hyd.history}
						today={ctx.date}
						goalMl={hyd.goalMl}
						compact
						class="opacity-80"
					/>
				</div>
			{/if}

			<!-- Age. -->
			<div
				class="pointer-events-none absolute bottom-1.5 left-2 flex items-center gap-1 rounded-full bg-white/70 px-1.5 py-0.5 text-[11px] font-medium text-emerald-900/70 backdrop-blur-sm"
			>
				<span>{age.toFixed(1)} yr</span>
				{#if fullGrown}
					<span class="text-emerald-700/60">· full grown</span>
				{/if}
			</div>

			<!-- Edit the environment + open the fullscreen view + log a cup. -->
			{#if !editing}
				<button
					type="button"
					class="absolute left-1.5 top-1.5 grid size-7 place-items-center rounded-full bg-white/80 text-emerald-900/70 shadow-sm backdrop-blur-sm transition-colors hover:bg-white"
					onclick={() => (settingsOpen = true)}
					aria-label="Edit the tree environment"
				>
					<Settings2 class="size-4" />
				</button>
				<button
					type="button"
					class="absolute bottom-1.5 right-1.5 grid size-7 place-items-center rounded-full bg-white/80 text-emerald-900/70 shadow-sm backdrop-blur-sm transition-colors hover:bg-white"
					onclick={() => (fullscreen = true)}
					aria-label="Open the tree in fullscreen"
				>
					<Eye class="size-4" />
				</button>
				{#if hyd}
					<button
						type="button"
						class="absolute right-1.5 top-1.5 flex items-center gap-1 rounded-full bg-white/80 px-2 py-1 text-[11px] font-medium text-sky-700 shadow-sm backdrop-blur-sm transition-colors hover:bg-white"
						onclick={logCup}
						aria-label="Log a cup of water you drank today"
					>
						<GlassWater class="size-3.5" />
						<span class="tabular-nums">{cups}/{goalCups}</span>
					</button>
				{/if}
			{/if}

			{#if watered && !editing}
				<div
					class="pointer-events-none absolute left-1/2 top-2 flex -translate-x-1/2 items-center gap-1 text-xs font-medium text-sky-600"
				>
					<Droplets class="size-4" />
					<span>{atCap ? 'Thriving' : 'Watered'}</span>
				</div>
			{/if}
		{/if}
	{/if}
</div>

<!-- Fullscreen view (portaled to <body>): a full-bleed, orbitable tree. -->
{#if fullscreen}
	<div
		use:portal
		class="fixed inset-0 z-50 bg-gradient-to-b from-sky-400 via-sky-200 to-emerald-100"
		role="dialog"
		aria-modal="true"
		aria-label="Tree fullscreen view"
	>
		{#if currentStage && preset && resolved && TreeView}
			{@const Comp = TreeView}
			<Comp
				stage={currentStage}
				spec={resolved.treeSpec}
				{preset}
				textureBaseUrl={TEX_BASE}
				interactive
				keyboard
				maxLeaves={8000}
				{rainKey}
				sky={cfg.sky}
				ground={cfg.ground}
				skyHdrUrl={cfg.skyHdrUrl}
				groundTexUrl={cfg.groundTexUrl}
			/>
		{/if}

		<button
			type="button"
			class="absolute left-4 top-4 flex items-center gap-1.5 rounded-full bg-white/80 px-3 py-1.5 text-sm font-medium text-emerald-900 shadow-sm backdrop-blur-sm transition-colors hover:bg-white"
			onclick={() => (fullscreen = false)}
		>
			<ArrowLeft class="size-4" /> Back
		</button>

		<button
			type="button"
			class="absolute right-4 top-4 grid size-9 place-items-center rounded-full bg-white/80 text-emerald-900 shadow-sm backdrop-blur-sm transition-colors hover:bg-white"
			onclick={() => (settingsOpen = true)}
			aria-label="Edit the tree environment"
		>
			<Settings2 class="size-4" />
		</button>

		<div class="pointer-events-none absolute left-1/2 top-4 -translate-x-1/2 text-center">
			<div class="text-base font-semibold text-emerald-950/80">{preset?.name ?? 'Your tree'}</div>
			<div class="text-xs text-emerald-900/60">
				{age.toFixed(1)} yr{fullGrown ? ' · full grown' : ''}
			</div>
		</div>

		<p
			class="pointer-events-none absolute bottom-4 left-4 max-w-[40%] text-[11px] leading-snug text-emerald-900/50"
		>
			Drag to orbit, scroll or pinch to zoom, arrow keys to look around.
		</p>

		{#if hyd}
			<div
				class="absolute bottom-16 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full bg-white/85 px-3 py-1.5 text-sm shadow-sm backdrop-blur-sm"
			>
				<GlassWater class="size-4 text-sky-700" />
				<span class="font-medium tabular-nums text-sky-800">{cups}/{goalCups} cups today</span>
				<button
					type="button"
					class="rounded-full bg-sky-600 px-2.5 py-0.5 text-xs font-medium text-white transition-colors hover:bg-sky-700"
					onclick={logCup}
				>
					+ Cup
				</button>
			</div>
		{/if}

		{#if !fullGrown}
			<Button size="sm" class="absolute bottom-4 right-4 gap-1.5" onclick={water}>
				<Droplets class="size-4" /> Water
			</Button>
		{:else}
			<div
				class="absolute bottom-4 right-4 rounded-full bg-emerald-100 px-3 py-1 text-xs font-medium text-emerald-700"
			>
				Thriving
			</div>
		{/if}
	</div>
{/if}

<!-- Environment editor (settings panel) — scene + water-per-tap + hydration. -->
<TreeSettings
	bind:open={settingsOpen}
	sky={cfg.sky}
	ground={cfg.ground}
	skyHdrUrl={cfg.skyHdrUrl}
	groundTexUrl={cfg.groundTexUrl}
	waterPerTap={perTap}
	hydrationHistory={hyd?.history}
	today={ctx.date}
	goalMl={hyd?.goalMl}
	{cups}
	{goalCups}
	onLogCup={hyd ? logCup : undefined}
	onChange={(patch) => onConfigChange?.(patch)}
/>
