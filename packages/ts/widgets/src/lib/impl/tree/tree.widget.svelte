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
	import type { Component } from 'svelte';
	import { Button } from '@pendi/ui/button';
	import TallyChart from '@pendi/ui/tally-chart';
	import { overlay } from '@pendi/ui/overlay';
	import { onMount, untrack } from 'svelte';
	import TreeSettings from './settings.svelte';
	import TreeConfig from './config.svelte';
	import { resolveTracker, pruneTally } from '../../tree-tracker.js';
	import { contentBox, fallbackTierOf, tierAtLeast } from '../../sizes.js';
	import { SHELL_PAD } from '../../shell-metrics.js';

	let { ctx, editing, configuring, onConfigureDone, onConfigChange, size }: WidgetProps = $props();

	// The tile IS the canvas (the shell exempts this widget's frame for exactly
	// that reason), so every layout decision here is "how much chrome can float
	// over the tree before it hems the tree in" — and that is a question about the
	// MEASURED box, never about the size token. The old `shapeOf(size) === 'micro'`
	// answered it from the token, so an iPad-mini `tile` (a 300 x 300 box) hid the
	// count, the trend and every control, while a 264 x 124 phone `wide` showed all
	// four at once. Pre-measure falls back to the token's shape capped at `card`.
	let cw = $state(0);
	let ch = $state(0);
	const box = $derived(contentBox(cw, ch, fallbackTierOf(size)));

	// Chrome ladder, ranked by what it helps you decide:
	//  1. the count against the goal + a way to add one — the reason the widget
	//     exists, so it is on every tile at every size (DESIGN.md rule 8);
	//  2. the fullscreen eye — the tree's detail surface, and from there settings;
	//  3. the settings gear and the age badge — a second cell of WIDTH to sit
	//     beside the count/eye without crowding a 124 px corner into it;
	//  4. the day-by-day trend — a real second axis of information, so it waits
	//     for a box with two cells on BOTH axes.
	const showGear = $derived(box.wide);
	const showAge = $derived(box.wide);
	const showTrend = $derived(tierAtLeast(box.tier, 'card'));
	const pad = $derived(SHELL_PAD[box.tier].class);
	const trendH = $derived(tierAtLeast(box.tier, 'rich') ? 'h-12' : 'h-9');
	// The empty plot is a drawing, so it scales with the box rather than sitting at
	// one size inside a 616 x 932 tower.
	const emptyIcon = $derived(
		tierAtLeast(box.tier, 'rich') ? 'size-12' : tierAtLeast(box.tier, 'card') ? 'size-8' : 'size-6'
	);
	const emptyText = $derived(
		tierAtLeast(box.tier, 'rich')
			? 'text-base'
			: tierAtLeast(box.tier, 'card')
				? 'text-sm'
				: 'text-xs'
	);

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

	/**
	 * One of whatever this tree counts. THE single "add one" action, wired to every
	 * surface that offers it — tapping the tree, the count chip on the tile, the
	 * fullscreen button, the settings row.
	 *
	 * It used to be two: `water()` (tap the tree: +1 and grow) and `logOne()` (the
	 * chip and the fullscreen "+1": tally only, tree unmoved). Same phrasing, same
	 * pixel language, silently different results — the coin flip DESIGN.md rule 8
	 * forbids. Growth is the reward for logging, so logging always waters.
	 */
	function water() {
		rainKey++; // rain on every watering gesture, grown or not
		// One write to the shared tree state: the day's tally, and the growth step
		// unless the tree is already at its cap (or has no geometry to grow into).
		const grow = baked && !fullGrown ? { waters: waters + 1 } : {};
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

	// The fullscreen view is a full-bleed z-50 overlay, so it is exactly the case
	// the overlay store exists for: declare it open and the app shell drops the
	// floating nav pill, which would otherwise sit on top of the Water button.
	$effect(() => {
		if (!fullscreen) return;
		// untrack: push() reads the overlay's own counter, so without this the effect
		// would depend on its own write and re-run forever (the ResponsiveModal note).
		return untrack(() => overlay.push());
	});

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

<!-- An empty plot: the sapling and its ONE line over a band of ground, so the tile
     reads as a place a tree goes and reaches its box instead of floating a small
     lump in the middle of a 300 px iPad-mini cell (DESIGN.md rule 6). -->
{#snippet emptyPlot(Icon: Component<{ class?: string }>, label: string)}
	<button
		type="button"
		class="flex size-full flex-col text-muted-foreground transition-colors hover:bg-muted/40"
		onclick={() => (pickerOpen = true)}
	>
		<span class="flex min-h-0 flex-1 flex-col items-center justify-center gap-1.5 px-2 text-center">
			<Icon class={emptyIcon} />
			<span class="{emptyText} max-w-full truncate font-medium">{label}</span>
		</span>
		<span class="h-1/3 w-full shrink-0 bg-gradient-to-b from-emerald-200/40 to-emerald-300/55"
		></span>
	</button>
{/snippet}

<div
	bind:clientWidth={cw}
	bind:clientHeight={ch}
	class="relative size-full overflow-hidden rounded-xl border bg-gradient-to-b from-sky-300 via-sky-100 to-emerald-100"
>
	{#if !treeId}
		{@render emptyPlot(Sprout, 'Plant a tree')}
	{:else if resolved === null}
		{@render emptyPlot(TreePine, 'Pick another tree')}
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
			<!-- Chrome floats OVER the canvas as one column, so the corners can never
			     land on top of each other the way four absolutely-placed badges did
			     (the age pill used to sit in the trend line). `pointer-events-none`
			     here, `pointer-events-auto` per control: every pixel the user is not
			     aiming at a button still drags the camera. -->
			<div class="pointer-events-none absolute inset-0 flex flex-col">
				<div class="flex items-start gap-1 {pad}">
					{#if showGear && !editing}
						<button
							type="button"
							class="pointer-events-auto grid size-7 shrink-0 place-items-center rounded-full bg-white/80 text-emerald-900/70 shadow-sm backdrop-blur-sm transition-colors pointer-coarse:size-9 hover:bg-white"
							onclick={() => (settingsOpen = true)}
							aria-label="Tree settings"
						>
							<Settings2 class="size-4" />
						</button>
					{/if}

					<!-- The count IS the primary control: this widget exists to be logged
					     to, so the chip survives every size, is a real tap target, and does
					     exactly what tapping the tree does. Editing hands taps to the board,
					     so it keeps the datum and drops the press. `max-w-full` + a
					     truncating count because the symbol and the goal are user input:
					     inside 124 px the honest failure is an ellipsis (rule 5), never a
					     chip that overruns the frame. -->
					{#snippet count()}
						<span class="shrink-0 text-sm leading-none">{tracker.symbol}</span>
						<span class="truncate tabular-nums">{todayCount}/{tracker.goal}</span>
						{#if tierAtLeast(box.tier, 'rich')}
							<span class="truncate opacity-70">{tracker.unit}</span>
						{/if}
					{/snippet}
					{#if editing}
						<span
							class="ml-auto flex max-w-full min-h-7 min-w-0 items-center gap-1 rounded-full bg-white/85 px-2 text-[11px] font-medium shadow-sm backdrop-blur-sm"
							style="color: {tracker.color}">{@render count()}</span
						>
					{:else}
						<button
							type="button"
							class="pointer-events-auto ml-auto flex max-w-full min-h-7 min-w-0 items-center gap-1 rounded-full bg-white/85 px-2 text-[11px] font-medium shadow-sm backdrop-blur-sm transition-colors pointer-coarse:min-h-9 hover:bg-white"
							style="color: {tracker.color}"
							onclick={water}
							aria-label="Water the tree. {todayCount} of {tracker.goal} {tracker.unit} today."
						>
							{@render count()}
						</button>
					{/if}
				</div>

				<!-- Watering lands in the middle, where no corner chrome can reach it. -->
				<div class="flex min-h-0 flex-1 items-center justify-center px-2">
					{#if watered && !editing}
						<span
							class="flex items-center gap-1 rounded-full bg-white/80 px-2 py-0.5 text-xs font-medium text-sky-700 shadow-sm backdrop-blur-sm"
						>
							<Droplets class="size-3.5 shrink-0" />
							{atCap ? 'Thriving' : 'Watered'}
						</span>
					{/if}
				</div>

				<div class="flex items-end gap-1 {pad}">
					{#if showAge}
						<span
							class="min-w-0 truncate rounded-full bg-white/70 px-1.5 py-0.5 text-[11px] font-medium text-emerald-900/70 backdrop-blur-sm"
						>
							{age.toFixed(1)} yr{fullGrown ? ' · full grown' : ''}
						</span>
					{/if}
					{#if !editing}
						<button
							type="button"
							class="pointer-events-auto ml-auto grid size-7 shrink-0 place-items-center rounded-full bg-white/80 text-emerald-900/70 shadow-sm backdrop-blur-sm transition-colors pointer-coarse:size-9 hover:bg-white"
							onclick={() => (fullscreen = true)}
							aria-label="Open the tree in fullscreen"
						>
							<Eye class="size-4" />
						</button>
					{/if}
				</div>

				<!-- The day-by-day trend, centred on today, as a soft bottom strip. Last
				     in the column, so the badges above sit clear of the line, and over a
				     breath of mist so the line reads against grass instead of vanishing
				     into it. -->
				{#if showTrend}
					<div class="{trendH} shrink-0 bg-gradient-to-t from-white/55 to-transparent">
						<TallyChart
							data={tallyHistory}
							today={ctx.date}
							goal={tracker.goal}
							color={tracker.graphColor}
							compact
							class="opacity-80"
						/>
					</div>
				{/if}
			</div>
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

		<!-- Top and bottom chrome clears the OS bars: this is a full-bleed fixed
		     overlay, so on a phone `top-4`/`bottom-4` alone puts the back button under
		     the status bar and the Water button under the system nav (AI.md). -->
		<button
			type="button"
			class="absolute left-4 top-[calc(1rem+env(safe-area-inset-top))] flex items-center gap-1.5 rounded-full bg-white/80 px-3 py-1.5 text-sm font-medium text-emerald-900 shadow-sm backdrop-blur-sm transition-colors hover:bg-white"
			onclick={() => (fullscreen = false)}
		>
			<ArrowLeft class="size-4" /> Back
		</button>

		<button
			type="button"
			class="absolute right-4 top-[calc(1rem+env(safe-area-inset-top))] grid size-9 place-items-center rounded-full bg-white/80 text-emerald-900 shadow-sm backdrop-blur-sm transition-colors hover:bg-white"
			onclick={() => (settingsOpen = true)}
			aria-label="Tree settings"
		>
			<Settings2 class="size-4" />
		</button>

		<div
			class="pointer-events-none absolute left-1/2 top-[calc(1rem+env(safe-area-inset-top))] max-w-[45%] -translate-x-1/2 text-center"
		>
			<div class="truncate text-base font-semibold text-emerald-950/80">
				{preset?.name ?? 'Your tree'}
			</div>
			<div class="text-xs text-emerald-900/60">
				{age.toFixed(1)} yr{fullGrown ? ' · full grown' : ''}
			</div>
		</div>

		<p
			class="pointer-events-none absolute bottom-[calc(1rem+var(--safe-area-inset-bottom,env(safe-area-inset-bottom)))] left-4 max-w-[40%] text-[11px] leading-snug text-emerald-900/50"
		>
			Drag to orbit, pinch to zoom.
		</p>

		<!-- The full reading of the tally lives here, in the detail: the tile carries
		     "3/8", this carries what the 8 is counted in and the week behind it. -->
		<div
			class="absolute bottom-[calc(4rem+var(--safe-area-inset-bottom,env(safe-area-inset-bottom)))] left-1/2 flex max-w-[80%] -translate-x-1/2 items-center gap-2 rounded-full bg-white/85 px-3 py-1.5 text-sm shadow-sm backdrop-blur-sm"
		>
			<span class="text-base leading-none">{tracker.symbol}</span>
			<span class="min-w-0 truncate font-medium tabular-nums" style="color: {tracker.color}"
				>{todayCount}/{tracker.goal} {tracker.unit} today</span
			>
		</div>

		<!-- One Water button, always: watering a full-grown tree still counts the day
		     (it just stops growing), so replacing it with a "Thriving" badge took the
		     detail surface's only log control away at exactly the wrong moment. -->
		<Button
			size="sm"
			class="absolute bottom-[calc(1rem+var(--safe-area-inset-bottom,env(safe-area-inset-bottom)))] right-4 gap-1.5"
			onclick={water}
		>
			<Droplets class="size-4" /> Water
		</Button>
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
	onLog={water}
	onChange={(patch) => update(patch)}
/>
