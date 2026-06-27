<script lang="ts">
	// The Tree widget — renders a saved 3D tree from the user's library as baked
	// geometry (no wasm here; generation happens in the isolated Tree Studio). Tap
	// to "water" it: advance to the next pre-baked growth stage, up to the tree's
	// hard cap. The chosen tree id + current stage live in this placement's config;
	// the app resolves the id to a baked-geometry blob via ctx.resolveTree. THREE +
	// the renderer are code-split (dynamic import) so they never weigh on first load.
	import type { WidgetProps, ResolvedTree, TreeWidgetConfig } from '../types.js';
	import type { BakedTree, TreeRenderer as Renderer } from '@pendi/florasynth';
	import { TreePine, Droplets, Sprout } from '@lucide/svelte';
	import { onMount } from 'svelte';

	let { ctx, editing, onConfigure, onConfigChange }: WidgetProps = $props();

	// Where the app serves bark/foliage textures (same-origin, non-isolated).
	const TEX_BASE = '/florasynth/textures/';

	const cfg = $derived(ctx.config as TreeWidgetConfig);
	const treeId = $derived(typeof cfg.treeItemId === 'string' ? cfg.treeItemId : null);
	const resolved = $derived<ResolvedTree | null | undefined>(
		treeId ? ctx.resolveTree?.(treeId) : null
	);
	const waters = $derived(Math.max(0, Math.round(cfg.waters ?? 0)));

	let canvas = $state<HTMLCanvasElement | null>(null);
	let lib: typeof import('@pendi/florasynth') | null = null;
	let renderer: Renderer | null = null;
	let baked = $state<BakedTree | null>(null);
	let bakedUrl: string | null = null;
	let loading = $state(false);
	let watered = $state(false);
	let atCap = $state(false);

	// Tap-to-water advances a continuous age (start + waters × perTap, capped); the
	// baked geometry is a set of keyframes, so we render the nearest keyframe ≤ age.
	const startYears = $derived(resolved?.treeSpec.startYears ?? 1);
	const capYears = $derived(Math.max(startYears, resolved?.treeSpec.growthCapYears ?? startYears));
	const perTap = $derived(Math.max(0.01, resolved?.treeSpec.growthPerTapYears ?? 0.25));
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

	// Load the renderer + the baked blob whenever the resolved tree changes.
	$effect(() => {
		const r = resolved;
		if (!r || !canvas) return;
		void load(r);
	});

	// Re-draw when the age crosses into a new keyframe (tap-to-water) without
	// re-fetching. Reading stageIndex registers it as this effect's dependency.
	$effect(() => {
		if (resolved && baked && renderer) drawStage(resolved, stageIndex);
	});

	async function load(r: ResolvedTree) {
		lib ??= await import('@pendi/florasynth');
		if (bakedUrl !== r.url) {
			loading = true;
			try {
				const buf = await (await fetch(r.url)).arrayBuffer();
				baked = lib.decodeBakedTree(buf);
				bakedUrl = r.url;
			} catch {
				baked = null;
			} finally {
				loading = false;
			}
		}
		if (baked) drawStage(r, stageIndex);
	}

	function drawStage(r: ResolvedTree, idx: number) {
		if (!lib || !baked || !canvas) return;
		renderer ??= new lib.TreeRenderer(canvas, {
			textureBaseUrl: TEX_BASE,
			background: null,
			autoRotate: true
		});
		const stage = Math.min(idx, baked.stages.length - 1);
		renderer.setTree(baked.stages[stage], lib.presetOr(r.treeSpec.presetId), r.treeSpec);
	}

	function water() {
		if (editing || !baked) return;
		if (fullGrown) {
			pulse(true); // already mature — gentle acknowledgement
			return;
		}
		onConfigChange?.({ waters: waters + 1 });
		pulse(false);
	}

	let pulseTimer: ReturnType<typeof setTimeout>;
	function pulse(cap: boolean) {
		watered = true;
		atCap = cap;
		clearTimeout(pulseTimer);
		pulseTimer = setTimeout(() => (watered = false), cap ? 500 : 800);
	}

	onMount(() => () => {
		clearTimeout(pulseTimer);
		renderer?.dispose();
	});
</script>

<div
	class="relative size-full overflow-hidden rounded-xl border bg-gradient-to-b from-sky-50 to-emerald-50/40"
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
		<!-- Tap anywhere to water (advance growth). Edit mode hands taps to the board. -->
		<button
			type="button"
			class="size-full cursor-pointer disabled:cursor-default"
			onclick={water}
			disabled={editing}
			aria-label="Water the tree"
		>
			<canvas bind:this={canvas} class="size-full"></canvas>
		</button>

		{#if (resolved === undefined || loading) && !baked}
			<div class="absolute inset-0 animate-pulse bg-muted/40"></div>
		{/if}

		{#if baked}
			<!-- Age + watering cue. -->
			<div
				class="pointer-events-none absolute bottom-1.5 left-2 flex items-center gap-1 text-[11px] font-medium text-emerald-900/70"
			>
				<span>{age.toFixed(1)} yr</span>
				{#if fullGrown}
					<span class="text-emerald-700/60">· full grown</span>
				{/if}
			</div>
			{#if watered && !editing}
				<div
					class="pointer-events-none absolute right-2 top-2 flex items-center gap-1 text-xs font-medium text-sky-600"
				>
					<Droplets class="size-4" />
					<span>{atCap ? 'Thriving' : 'Watered'}</span>
				</div>
			{/if}
		{/if}
	{/if}
</div>
