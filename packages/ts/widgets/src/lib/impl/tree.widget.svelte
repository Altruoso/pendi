<script lang="ts">
	// The Tree widget — renders a saved 3D tree from the user's library as baked
	// geometry (no wasm here; generation happens in the isolated Tree Studio). The
	// tile is a calm auto-rotating preview; tapping it (outside edit mode) opens an
	// expanded view you can orbit/zoom/pan with touch, mouse, or keyboard. A water
	// button advances growth to the next pre-baked stage, up to the tree's cap. The
	// chosen tree id + waters live in this placement's config; the app resolves the
	// id to a baked-geometry blob via ctx.resolveTree. THREE + Threlte are
	// code-split (dynamic import) so they never weigh on first load.
	import type { WidgetProps, ResolvedTree, TreeWidgetConfig } from '../types.js';
	import type { BakedTree, BakedStage, PresetMeta } from '@pendi/florasynth';
	import { TreePine, Droplets, Sprout, Maximize2 } from '@lucide/svelte';
	import { Button } from '@pendi/ui/button';
	import * as Dialog from '@pendi/ui/dialog';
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

	// Loaded lazily so a board without a tree never pulls THREE/Threlte.
	let lib = $state<typeof import('@pendi/florasynth') | null>(null);
	let TreeView = $state<typeof import('./tree-view.svelte').default | null>(null);
	let baked = $state<BakedTree | null>(null);
	let bakedUrl: string | null = null;
	let loading = $state(false);
	let expanded = $state(false);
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
			const buf = await (await fetch(r.url)).arrayBuffer();
			baked = lib.decodeBakedTree(buf);
			bakedUrl = r.url;
		} catch {
			baked = null;
		} finally {
			loading = false;
		}
	}

	function openExpanded() {
		if (editing || !treeId) return;
		expanded = true;
	}

	function water() {
		if (!baked) return;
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

	onMount(() => () => clearTimeout(pulseTimer));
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
		<!-- Tap to open the expanded view. Edit mode hands taps to the board. -->
		<button
			type="button"
			class="group size-full cursor-pointer disabled:cursor-default"
			onclick={openExpanded}
			disabled={editing}
			aria-label="Open the tree in an expanded view"
		>
			{#if currentStage && preset && resolved && TreeView}
				{@const Comp = TreeView}
				<Comp
					stage={currentStage}
					spec={resolved.treeSpec}
					{preset}
					textureBaseUrl={TEX_BASE}
					interactive={false}
					autoRotate
				/>
			{/if}
			{#if !editing && baked}
				<span
					class="absolute right-1.5 top-1.5 grid size-6 place-items-center rounded-full bg-white/70 text-emerald-900/70 opacity-0 backdrop-blur-sm transition-opacity group-hover:opacity-100"
				>
					<Maximize2 class="size-3.5" />
				</span>
			{/if}
		</button>

		{#if (resolved === undefined || loading || !TreeView) && !baked}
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

			<!-- Water without expanding. -->
			{#if !editing}
				<button
					type="button"
					class="absolute bottom-1.5 right-1.5 grid size-7 place-items-center rounded-full bg-white/80 text-sky-600 shadow-sm backdrop-blur-sm transition-colors hover:bg-white disabled:opacity-60"
					onclick={(e) => {
						e.stopPropagation();
						water();
					}}
					aria-label="Water the tree"
				>
					<Droplets class="size-4" />
				</button>
			{/if}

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

<!-- Expanded view: a full-bleed, orbitable tree. -->
<Dialog.Root bind:open={expanded}>
	<Dialog.Content class="max-w-3xl overflow-hidden p-0 sm:rounded-2xl">
		<div
			class="relative h-[72vh] max-h-[640px] w-full bg-gradient-to-b from-sky-50 to-emerald-50/40"
		>
			{#if currentStage && preset && resolved && TreeView && expanded}
				{@const Comp = TreeView}
				<Comp
					stage={currentStage}
					spec={resolved.treeSpec}
					{preset}
					textureBaseUrl={TEX_BASE}
					interactive
					autoRotate={false}
					maxLeaves={8000}
				/>
			{/if}

			<div class="pointer-events-none absolute left-4 top-4 flex flex-col gap-0.5">
				<Dialog.Title class="text-base font-semibold text-emerald-950/80">
					{preset?.name ?? 'Your tree'}
				</Dialog.Title>
				<span class="text-xs text-emerald-900/60">
					{age.toFixed(1)} yr{fullGrown ? ' · full grown' : ''}
				</span>
			</div>

			<p
				class="pointer-events-none absolute bottom-4 left-4 max-w-[60%] text-[11px] leading-snug text-emerald-900/50"
			>
				Drag to orbit, scroll or pinch to zoom, arrow keys to look around.
			</p>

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
	</Dialog.Content>
</Dialog.Root>
