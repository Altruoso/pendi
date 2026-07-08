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
	import type {
		WidgetProps,
		ResolvedTree,
		TreeWidgetConfig,
		TreeWidgetState
	} from '../../types.js';
	import type { BakedTree, BakedStage, PresetMeta } from '@pendi/florasynth';
	import { TreePine, Droplets, Sprout, Eye, ArrowLeft, Settings2 } from '@lucide/svelte';
	import { Button } from '@pendi/ui/button';
	import TallyChart from '@pendi/ui/tally-chart';
	import { onMount } from 'svelte';
	import TreeSettings from './settings.svelte';
	import TreeConfig from './config.svelte';
	import { resolveTracker, pruneTally } from '../../tree-tracker.js';
	import { shapeOf } from '../../sizes.js';

	let { ctx, editing, configuring, onConfigureDone, onConfigChange, size }: WidgetProps = $props();

	// At tile size the 3D tree fills the cell with no room for overlay chrome, so we
	// show just the living tree + tap-to-water; the tally chart, age badge, and the
	// settings/fullscreen/log controls return at every larger shape.
	const micro = $derived(shapeOf(size) === 'micro');

	// The widget OWNS its config UI (choose-a-tree). The board's edit-mode gear
	// flips `configuring` (open on its rising edge); any close releases the board's
	// request. The empty "plant a tree" cell opens it directly.
	let pickerOpen = $state(false);
	$effect(() => {
		if (configuring) pickerOpen = true;
	});
	let prevPickerOpen = false;
	$effect(() => {
		if (prevPickerOpen && !pickerOpen) onConfigureDone?.();
		prevPickerOpen = pickerOpen;
	});

	// Where the app serves bark/foliage textures (same-origin, non-isolated).
	const TEX_BASE = '/florasynth/textures/';

	const cfg = $derived(ctx.config as TreeWidgetConfig);
	const treeId = $derived(typeof cfg.treeItemId === 'string' ? cfg.treeItemId : null);
	const resolved = $derived<ResolvedTree | null | undefined>(
		treeId ? ctx.resolveTree?.(treeId) : null
	);

	// Growth + environment + daily tally live on the TREE entity (shared by every
	// placement of this tree, on any dashboard/device), resolved by the app — NOT on
	// this placement. `undefined` while loading / when the host gives no port → render
	// an empty (sapling) state; a write goes back through updateTreeState.
	const sharedState = $derived<TreeWidgetState | null | undefined>(
		treeId ? ctx.resolveTreeState?.(treeId) : null
	);
	const treeState = $derived<TreeWidgetState>(sharedState ?? {});
	function update(patch: Partial<TreeWidgetState>) {
		if (treeId) ctx.updateTreeState?.(treeId, patch);
	}

	const waters = $derived(Math.max(0, Math.round(treeState.waters ?? 0)));

	// Loaded lazily so a board without a tree never pulls THREE/Threlte.
	let lib = $state<typeof import('@pendi/florasynth') | null>(null);
	let TreeView = $state<typeof import('./view.svelte').default | null>(null);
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
		Math.max(0.01, treeState.waterPerTap ?? resolved?.treeSpec.growthPerTapYears ?? 0.25)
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
		if (!TreeView) void import('./view.svelte').then((m) => (TreeView = m.default));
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

	// The tree is a generic per-day tally — water it to add 1 of whatever it counts
	// (cups of water, times you stood up, …). The description and the daily counts
	// live on the tree entity (shared state), so every placement reflects the same.
	const tracker = $derived(resolveTracker(treeState.tracker));
	const tally = $derived(treeState.tally ?? {});
	const todayCount = $derived(tally[ctx.date] ?? 0);
	const tallyHistory = $derived(Object.entries(tally).map(([date, value]) => ({ date, value })));
	/** The state patch that bumps today's count by `by` (pruned to recent days). */
	function tallyPatch(by = 1): { tally: Record<string, number> } {
		return { tally: pruneTally({ ...tally, [ctx.date]: Math.max(0, todayCount + by) }) };
	}
	function logOne() {
		update(tallyPatch(1));
	}

	function water() {
		if (!baked) return;
		rainKey++; // rain on every watering gesture, grown or not
		// Watering is one of whatever you're tracking — bump the day's tally, and grow
		// the tree (unless it's at its cap), in one write to the shared tree treeState.
		const grow = !fullGrown ? { waters: waters + 1 } : {};
		update({ ...tallyPatch(1), ...grow });
		pulse(fullGrown);
	}

	// One-time migration: a tree planted before growth/settings moved onto the entity
	// still carries them on THIS placement's config. The first time we see the tree
	// with empty shared state, seed the entity from the placement so nothing is lost.
	// (First placement encountered wins — acceptable for a days-old feature.)
	let seeded = false;
	$effect(() => {
		if (seeded || !treeId || sharedState === undefined || sharedState === null) return;
		seeded = true;
		if (Object.keys(sharedState).length) return; // tree already has shared state
		const legacy = legacyStateFromConfig(cfg);
		if (legacy) update(legacy);
	});
	function legacyStateFromConfig(c: TreeWidgetConfig): Partial<TreeWidgetState> | null {
		const out: Record<string, unknown> = {};
		for (const k of [
			'waters',
			'waterPerTap',
			'sky',
			'ground',
			'skyHdrUrl',
			'groundTexUrl',
			'tracker',
			'tally'
		] as const) {
			if (c[k] !== undefined) out[k] = c[k];
		}
		return Object.keys(out).length ? (out as Partial<TreeWidgetState>) : null;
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
			class="flex size-full flex-col items-center justify-center gap-2 p-3 text-center text-muted-foreground transition-colors hover:bg-muted/40"
			onclick={() => (pickerOpen = true)}
		>
			<Sprout class="size-6" />
			<span class="text-xs font-medium">Plant a tree</span>
		</button>
	{:else if resolved === null}
		<button
			type="button"
			class="flex size-full flex-col items-center justify-center gap-2 p-3 text-center text-muted-foreground transition-colors hover:bg-muted/40"
			onclick={() => (pickerOpen = true)}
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
				sky={treeState.sky}
				ground={treeState.ground}
				skyHdrUrl={treeState.skyHdrUrl}
				groundTexUrl={treeState.groundTexUrl}
			/>
		{/if}

		{#if (resolved === undefined || loading || !TreeView) && !baked}
			<div class="absolute inset-0 animate-pulse bg-muted/40"></div>
		{/if}

		{#if baked}
			{#if !micro}
				<!-- The day's count trend, centred on today, as a soft bottom strip. -->
				<div class="pointer-events-none absolute inset-x-0 bottom-0 h-9">
					<TallyChart
						data={tallyHistory}
						today={ctx.date}
						goal={tracker.goal}
						color={tracker.graphColor}
						compact
						class="opacity-80"
					/>
				</div>

				<!-- Age. -->
				<div
					class="pointer-events-none absolute bottom-1.5 left-2 flex items-center gap-1 rounded-full bg-white/70 px-1.5 py-0.5 text-[11px] font-medium text-emerald-900/70 backdrop-blur-sm"
				>
					<span>{age.toFixed(1)} yr</span>
					{#if fullGrown}
						<span class="text-emerald-700/60">· full grown</span>
					{/if}
				</div>
			{/if}

			<!-- Edit the tree + open the fullscreen view + log one of what it counts. -->
			{#if !editing && !micro}
				<button
					type="button"
					class="absolute left-1.5 top-1.5 grid size-7 place-items-center rounded-full bg-white/80 text-emerald-900/70 shadow-sm backdrop-blur-sm transition-colors hover:bg-white"
					onclick={() => (settingsOpen = true)}
					aria-label="Configure this tree"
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
				<button
					type="button"
					class="absolute right-1.5 top-1.5 flex items-center gap-1 rounded-full bg-white/80 px-2 py-1 text-[11px] font-medium shadow-sm backdrop-blur-sm transition-colors hover:bg-white"
					style="color: {tracker.color}"
					onclick={logOne}
					aria-label="Log one: {tracker.label}"
				>
					<span class="text-sm leading-none">{tracker.symbol}</span>
					<span class="tabular-nums">{todayCount}/{tracker.goal}</span>
				</button>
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
				sky={treeState.sky}
				ground={treeState.ground}
				skyHdrUrl={treeState.skyHdrUrl}
				groundTexUrl={treeState.groundTexUrl}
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

		<div
			class="absolute bottom-16 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full bg-white/85 px-3 py-1.5 text-sm shadow-sm backdrop-blur-sm"
		>
			<span class="text-base leading-none">{tracker.symbol}</span>
			<span class="font-medium tabular-nums" style="color: {tracker.color}"
				>{todayCount}/{tracker.goal} {tracker.unit} today</span
			>
			<button
				type="button"
				class="rounded-full px-2.5 py-0.5 text-xs font-medium text-white transition-opacity hover:opacity-90"
				style="background: {tracker.color}"
				onclick={logOne}
			>
				+1
			</button>
		</div>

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

<!-- Config — choose which saved tree this placement renders (the widget owns it). -->
<TreeConfig
	bind:open={pickerOpen}
	library={ctx.library}
	initial={ctx.config}
	placementUid={ctx.placementUid}
	onsave={(cfg) => onConfigChange?.({ ...cfg })}
/>

<!-- Settings panel — scene + water-per-tap + what this tree tracks. Edits write to
     the shared tree state, so every placement of this tree updates together. -->
<TreeSettings
	bind:open={settingsOpen}
	sky={treeState.sky}
	ground={treeState.ground}
	skyHdrUrl={treeState.skyHdrUrl}
	groundTexUrl={treeState.groundTexUrl}
	waterPerTap={perTap}
	{tracker}
	{tallyHistory}
	{todayCount}
	today={ctx.date}
	onLog={logOne}
	onChange={(patch) => update(patch)}
/>
