<script lang="ts">
	// The Tree widget — a saved 3D tree from the person's library, rendered as baked
	// geometry (no wasm here; generation happens in the isolated Tree Studio). The
	// tile IS the canvas: drag/pinch to orbit, tap to water, an eye to go
	// fullscreen. The app resolves the chosen tree id to a geometry blob through
	// `ctx.resolveTree` and fetches the bytes through `ctx.fetchAsset`. THREE and
	// Threlte are code-split so a board without a tree never pulls them.
	//
	// DESIGN.md §"The tier ladder" is the layout calibration — every rung below is
	// gated on the MEASURED box, and on the axis its own budget runs out on.
	import type {
		WidgetProps,
		ResolvedTree,
		TreeWidgetConfig,
		TreeWidgetState
	} from '../../types.js';
	import type { BakedTree, BakedStage, PresetMeta } from '@pendi/florasynth';
	import { TREE_TEXTURE_BASE } from './textures.js';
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
	import { SHELL_PAD, SHELL_BORDER_PX } from '../../shell-metrics.js';

	let { ctx, editing, configuring, onConfigureDone, onConfigChange, size }: WidgetProps = $props();

	let cw = $state(0);
	let ch = $state(0);
	// GIVE THE LADDER THE CELL, NOT THE PADDING BOX. `clientWidth`/`clientHeight`
	// exclude the border, so the numbers bound below are 2 px short on each axis of
	// the box the cell handed us — and `TIER_BREAKPOINTS` is calibrated against the
	// CELL. Two pixels only matter at a threshold, which is exactly where they land:
	// a 240 px board (a ~280 px Fold cover screen) makes a 1×1 224 square, the
	// `card` line to the pixel, so the unadjusted read demotes it to `micro` and
	// drops the gear, the age AND the trend from a box with room for all three.
	// `cw`/`ch` stay the box the chrome really paints into; only the tier question
	// gets the frame back. Pre-measure keeps the frame at 0, so `contentBox` returns
	// the capped token fallback rather than reading `2 × 2` as `nano`.
	const frame = $derived({
		w: cw > 0 ? cw + 2 * SHELL_BORDER_PX : 0,
		h: ch > 0 ? ch + 2 * SHELL_BORDER_PX : 0
	});
	const box = $derived(contentBox(cw, ch, fallbackTierOf(size), frame));

	// The chrome ladder, ranked by what it helps you decide. The count against the
	// goal and a way to add one ride every tile at every size (rule 8), and the eye
	// is the tree's detail surface; the three rungs below it each answer on the axis
	// their own budget runs out on:
	//  • the age badge — the second DATUM, sharing the bottom row with the eye, so
	//    it needs a second cell on EITHER axis rather than specifically across. A
	//    124 px rail leaves 100 after `p-3`, the eye takes 36 and the gap 4, and
	//    "3.0 yr" is ~42 of the remaining 60. Only `micro` has neither axis, and
	//    there the cost is a second row of chrome over a 124 px tree.
	//  • the settings gear — the one control sharing the TOP row with the count
	//    chip, and the count is the primary datum: inside that same 100 px a
	//    two-digit goal ("12/100") already spends ~66, so a 36 px gear beside it
	//    truncates the number. Width, and only width, and settings stay one tap
	//    away through the eye (rule 7).
	//  • the day-by-day trend — a 15-day x-domain, so as much a width question as a
	//    height one: inside a rail the week compresses to a ~60 px squiggle.
	const showGear = $derived(box.wide);
	const showAge = $derived(box.wide || box.tall);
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

	// The widget owns its config UI; the board's gear only flips `configuring`.
	let pickerOpen = $state(false);
	$effect(() => {
		if (configuring) pickerOpen = true;
	});
	let prevPickerOpen = false;
	$effect(() => {
		if (prevPickerOpen && !pickerOpen) onConfigureDone?.();
		prevPickerOpen = pickerOpen;
	});

	// The bark/foliage textures are served `max-age=604800` with no revalidation, so
	// bytes that change under the same name are held for a week by every browser
	// with the old copy. The admin-managed epoch changes the cache KEY instead.
	//
	// IT GOES DOWN AS THE NUMBER IT IS, beside the texture DIRECTORY, and the scene
	// stamps each finished file url (`assetFileUrl` splices the file in ahead of any
	// query, so the epoch lands last). Do not ALSO pre-apply it to the base: the
	// base is a directory, so a stamped base comes back double-stamped —
	// `…/bark_color2.jpg?v=3&v=3`, which fetches, but is a second cache key for the
	// same bytes — and a scene that appends the file name onto a stamped base asks
	// for `…/textures/?v=3/bark_color2.jpg`, where the `?` ends the path and the
	// request is for the bare directory: 403 in production, and permanent, since the
	// epoch only climbs.
	const assetVersion = $derived(ctx.assetVersion);

	const cfg = $derived(ctx.config as TreeWidgetConfig);
	const treeId = $derived(typeof cfg.treeItemId === 'string' ? cfg.treeItemId : null);
	const resolved = $derived<ResolvedTree | null | undefined>(
		treeId ? ctx.resolveTree?.(treeId) : null
	);

	// Growth, environment and the daily tally live on the TREE entity — shared by
	// every placement of this tree, on any board or device — never on this
	// placement. `undefined` means loading, or a host with no port, and renders the
	// sapling state.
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
			// `ctx.fetchAsset` lets the native shell read the cross-origin blob through
			// a CORS-bypassing transport; the WebView's own fetch cannot.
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

	// The tree is a generic per-day tally: water it to add 1 of whatever it counts
	// (cups of water, times you stood up, …).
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
	 * surface that offers it — tapping the tree, the count chip, the fullscreen
	 * button, the settings row. One function and not two, because two gestures with
	 * the same phrasing and the same pixel language doing different things is the
	 * coin flip rule 8 forbids. Growth is the reward for logging, so logging waters.
	 */
	function water() {
		rainKey++; // rain on every watering gesture, grown or not
		// ONE write to the shared state: the day's tally, plus the growth step unless
		// the tree is at its cap (or has no geometry to grow into).
		const grow = baked && !fullGrown ? { waters: waters + 1 } : {};
		update({ ...tallyPatch(1), ...grow });
		pulse(fullGrown);
	}

	// One-time migration: a tree planted before growth/settings moved onto the entity
	// still carries them on THIS placement's config, so the first sighting with
	// empty shared state seeds the entity from the placement. First placement
	// encountered wins.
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

	// The fullscreen view is a full-bleed z-50 overlay, so it declares itself to the
	// overlay store and the app shell drops the floating nav pill, which would
	// otherwise sit on top of the Water button.
	$effect(() => {
		if (!fullscreen) return;
		// `untrack`, or the effect depends on its own write (`push()` reads the
		// overlay's counter) and re-runs forever.
		return untrack(() => overlay.push());
	});

	$effect(() => {
		if (!fullscreen) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') fullscreen = false;
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	});

	// At <body>, so a board/gridstack transform on an ancestor cannot trap
	// `position: fixed` inside the grid cell.
	function portal(node: HTMLElement) {
		document.body.appendChild(node);
		return { destroy: () => node.remove() };
	}

	onMount(() => () => clearTimeout(pulseTimer));
</script>

<!-- An empty plot: the sapling and its ONE line over a band of ground, so the tile
     reads as a place a tree goes and reaches its box rather than floating a small
     lump in the middle of a 300 px iPad-mini cell (rule 6).

     THE INK IS FIXED BECAUSE THE SCENE IS. This tile paints its own sky and grass
     and ignores the theme, so a theme token over it is a foreground picked for a
     background that is not there: `text-muted-foreground` is L≈0.70 in dusk and
     dark, ~2:1 on an L≈0.93 sky. So the label rides the same white pill as the
     count and the age, in the same `emerald-900`, and the sapling is emerald over
     sky at ~5:1 — past the 3:1 WCAG 2.2 asks of a graphic. The hover wash is a
     light one for the same reason: `bg-muted/40` darkens a light scene in dark
     mode. -->
{#snippet emptyPlot(Icon: Component<{ class?: string }>, label: string)}
	<!-- `items-stretch` IS NOT REDUNDANT — do not delete it as a no-op. WebKit up to
	     and including iOS 18 gives `button` `align-items: flex-start` in its UA
	     sheet, and this button sets no `items-*` of its own, so the body span below
	     shrink-wraps to 98 px and hugs the left while `items-center` dutifully
	     centres the sapling INSIDE those 98 px. iOS 26 dropped the UA rule and
	     Chromium never had it, so the gallery, the audit and a 26.x simulator all
	     render it correctly; iOS 18 is still the deployment floor. Same fix, same
	     reason, on the to-dos empty invite. -->
	<button
		type="button"
		class="flex size-full flex-col items-stretch text-emerald-900 transition-colors hover:bg-white/25"
		onclick={() => (pickerOpen = true)}
	>
		<span class="flex min-h-0 flex-1 flex-col items-center justify-center gap-1.5 px-2 text-center">
			<Icon class="{emptyIcon} opacity-80" />
			<span
				class="{emptyText} max-w-full truncate rounded-full bg-white/85 px-2 py-0.5 font-medium shadow-sm backdrop-blur-sm"
				>{label}</span
			>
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
				textureBaseUrl={TREE_TEXTURE_BASE}
				{assetVersion}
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
			<!-- Chrome floats OVER the canvas as ONE column, so no two pieces of it can
			     land on top of each other the way absolutely-placed badges do.
			     `pointer-events-none` here, `pointer-events-auto` per control: every
			     pixel not aimed at a button still drags the camera. -->
			<div class="pointer-events-none absolute inset-0 flex flex-col">
				<div class="flex items-start gap-1 {pad}">
					{#if showGear && !editing}
						<button
							type="button"
							class="pointer-events-auto grid size-7 shrink-0 place-items-center rounded-full bg-white/80 text-emerald-900 shadow-sm backdrop-blur-sm transition-colors pointer-coarse:size-9 hover:bg-white"
							onclick={() => (settingsOpen = true)}
							aria-label="Tree settings"
						>
							<Settings2 class="size-4" />
						</button>
					{/if}

					<!-- The count IS the primary control (rule 8), so the chip survives every
					     size, is a real tap target, and does exactly what tapping the tree
					     does. Editing hands taps to the board, so it keeps the datum and
					     drops the press. It truncates because the symbol and the goal are
					     user input: inside 124 px the honest failure is an ellipsis (rule 5),
					     never a chip that overruns the frame.

					     THE INK IS SOLID, AND THE ACCENT LIVES ON THE BORDER. Settings expose
					     `tracker.color` as a free `<input type="color">`, so a chip rendered
					     in it makes the headline number's legibility a hue picked blind: the
					     DEFAULT #2f76c4 is 4.26:1 on this plate and five of the eight offered
					     swatches are worse (#3aa06b is 3.03:1), under the 4.5:1 WCAG 2.2 AA
					     floor at 11 px. Solid `emerald-900` never drops below 6.89:1 —
					     `bg-white/85` over a PURE BLACK scene, the plate's worst case — so no
					     sky or HDRI can take this number down, and the colour keeps a place
					     as the pill's border, where an unlucky pick is invisible rather than
					     illegible. The unit carries no `opacity-70` for the same reason: 70%
					     composites to 4.1:1. -->
					{#snippet count()}
						<span class="shrink-0 text-sm leading-none">{tracker.symbol}</span>
						<span class="truncate tabular-nums">{todayCount}/{tracker.goal}</span>
						{#if tierAtLeast(box.tier, 'rich')}
							<span class="truncate font-normal">{tracker.unit}</span>
						{/if}
					{/snippet}
					{#if editing}
						<span
							class="ml-auto flex max-w-full min-h-7 min-w-0 items-center gap-1 rounded-full border bg-white/85 px-2 text-[11px] font-medium text-emerald-900 shadow-sm backdrop-blur-sm"
							style="border-color: {tracker.color}">{@render count()}</span
						>
					{:else}
						<button
							type="button"
							class="pointer-events-auto ml-auto flex max-w-full min-h-7 min-w-0 items-center gap-1 rounded-full border bg-white/85 px-2 text-[11px] font-medium text-emerald-900 shadow-sm backdrop-blur-sm transition-colors pointer-coarse:min-h-9 hover:bg-white"
							style="border-color: {tracker.color}"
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
						<!-- Solid ink, not `/70`: the badge is 11 px TEXT on a translucent pill
						     over a scene the user chooses, and `emerald-900/70` composites to
						     ~4.2:1 even over white — under the 4.5 WCAG 2.2 AA asks. Solid
						     holds ≥ 5.6:1 over every ground preset, dark ones included. -->
						<span
							class="min-w-0 truncate rounded-full bg-white/70 px-1.5 py-0.5 text-[11px] font-medium text-emerald-900 backdrop-blur-sm"
						>
							{age.toFixed(1)} yr{fullGrown ? ' · full grown' : ''}
						</span>
					{/if}
					{#if !editing}
						<button
							type="button"
							class="pointer-events-auto ml-auto grid size-7 shrink-0 place-items-center rounded-full bg-white/80 text-emerald-900 shadow-sm backdrop-blur-sm transition-colors pointer-coarse:size-9 hover:bg-white"
							onclick={() => (fullscreen = true)}
							aria-label="Open the tree in fullscreen"
						>
							<Eye class="size-4" />
						</button>
					{/if}
				</div>

				<!-- Last in the column, so the badges above sit clear of the line, and over
				     a breath of mist so the line reads against grass rather than vanishing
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
				textureBaseUrl={TREE_TEXTURE_BASE}
				{assetVersion}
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
		     overlay, so on a phone `top-4`/`bottom-4` alone puts Back under the status
		     bar and Water under the system nav (AI.md).

		     TWO ROWS, NOT SIX ABSOLUTES. A per-piece `absolute` with a percentage width
		     (`max-w-[45%]`, `bottom-[4rem]`) bets that a label's rendered width never
		     grows, and OpenDyslexic is ~35% wider than Inter, so at 320 the centred
		     title runs under Back. A flex row with `min-w-0` + `truncate` cannot
		     overlap at any width in any face.

		     EVERY LABEL RIDES A PILL, because a label over a scene the person paints is
		     a foreground with no known background: solid emerald-950 is 1.0:1 on the
		     `night` sky (#0c1430), and the orbit hint sits over the GROUND disc (2.0:1
		     on grass) at ANY sky. A white-alpha plate has a WORST case, which is what
		     makes it safe rather than lucky — over a pure black backdrop `bg-white/70`
		     puts emerald-900 at 4.64:1 and `bg-white/80` at 6.05:1, both past the 4.5:1
		     AA floor. -->
		<div
			class="pointer-events-none absolute inset-x-0 top-[calc(1rem+env(safe-area-inset-top))] flex items-start gap-2 px-4"
		>
			<!-- `min-h-9` on a coarse pointer: Back is how a phone leaves this overlay
			     (there is no Escape key there), and `py-1.5` around `text-sm` measures
			     32 — under the 36 rule 7 sets. The gear beside it is already `size-9`. -->
			<button
				type="button"
				class="pointer-events-auto flex shrink-0 items-center gap-1.5 rounded-full bg-white/80 px-3 py-1.5 text-sm font-medium text-emerald-900 shadow-sm backdrop-blur-sm transition-colors pointer-coarse:min-h-9 hover:bg-white"
				onclick={() => (fullscreen = false)}
			>
				<ArrowLeft class="size-4 shrink-0" /> Back
			</button>

			<div class="flex min-w-0 flex-1 justify-center">
				<div
					class="min-w-0 rounded-2xl bg-white/80 px-3 py-1 text-center shadow-sm backdrop-blur-sm"
				>
					<div class="truncate text-base font-semibold text-emerald-950">
						{preset?.name ?? 'Your tree'}
					</div>
					<div class="truncate text-xs text-emerald-900">
						{age.toFixed(1)} yr{fullGrown ? ' · full grown' : ''}
					</div>
				</div>
			</div>

			<button
				type="button"
				class="pointer-events-auto grid size-9 shrink-0 place-items-center rounded-full bg-white/80 text-emerald-900 shadow-sm backdrop-blur-sm transition-colors hover:bg-white"
				onclick={() => (settingsOpen = true)}
				aria-label="Tree settings"
			>
				<Settings2 class="size-4" />
			</button>
		</div>

		<div
			class="pointer-events-none absolute inset-x-0 bottom-[calc(1rem+var(--safe-area-inset-bottom,env(safe-area-inset-bottom)))] flex flex-col items-center gap-2 px-4"
		>
			<!-- The full reading: the tile carries "3/8", this carries what the 8 is
			     counted in. Solid ink for the same reason as the tile's chip. -->
			<div
				class="flex max-w-full items-center gap-2 rounded-full border bg-white/85 px-3 py-1.5 text-sm text-emerald-900 shadow-sm backdrop-blur-sm"
				style="border-color: {tracker.color}"
			>
				<span class="shrink-0 text-base leading-none">{tracker.symbol}</span>
				<span class="min-w-0 truncate font-medium tabular-nums"
					>{todayCount}/{tracker.goal} {tracker.unit} today</span
				>
			</div>

			<div class="flex w-full items-end justify-between gap-2">
				<p
					class="min-w-0 rounded-lg bg-white/70 px-2 py-1 text-[11px] leading-snug text-emerald-900 backdrop-blur-sm"
				>
					Drag to orbit, pinch to zoom.
				</p>

				<!-- One Water button, ALWAYS: watering a full-grown tree still counts the
				     day, it just stops growing, so a "Thriving" badge in its place would
				     take this surface's only log control away. `lg` (h-9) and not `sm`
				     (h-7), because rule 8 puts a primary action's floor at 36 px. -->
				<Button size="lg" class="pointer-events-auto shrink-0 gap-1.5" onclick={water}>
					<Droplets class="size-4" /> Water
				</Button>
			</div>
		</div>
	</div>
{/if}

<TreeConfig
	bind:open={pickerOpen}
	library={ctx.library}
	initial={ctx.config}
	placementUid={ctx.placementUid}
	onsave={(cfg) => onConfigChange?.({ ...cfg })}
/>

<!-- Edits write to the shared tree state, so every placement updates together. -->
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
