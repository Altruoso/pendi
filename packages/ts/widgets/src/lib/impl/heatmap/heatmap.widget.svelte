<script lang="ts">
	// The tracker widget: a heatmap / histogram / line VIEW over a shared tracker
	// (a named metric + dated series). The data source is the tracker entity, so
	// every placement of the same tracker shows one live series; logging or a
	// retroactive edit here updates them all. Fully responsive across the nine
	// sizes via shapeOf(size); the representation (heatmap default; histogram/line
	// on wider shapes) and span (month/quarter/year) are per-placement config, so
	// the same tracker can be a year heatmap on the desktop board and a +1 tile on
	// the phone. `manual` trackers log + edit here; `derived` (ambient signal) and
	// `external` are read-only (a derived tracker's series is computed by the host).
	import type { WidgetProps } from '../../types.js';
	import { trackerSignalDef } from '@pendi/types';
	import { shapeOf } from '../../sizes.js';
	import { Plus, Pencil, Settings2, Flame, BarChart3 } from '@lucide/svelte';
	import { todayISO, addDays, colorScale, momentum, series, type ISODate } from './cells.js';
	import { levelBg, baseColor } from './palette.js';
	import HeatmapGrid from './heatmap-grid.svelte';
	import MiniBars from './mini-bars.svelte';
	import MiniLine from './mini-line.svelte';
	import HeatmapConfig from './config.svelte';
	import HeatmapEditor from './editor.svelte';

	let { ctx, size, editing, configuring, onConfigureDone, onConfigChange, onOpen }: WidgetProps =
		$props();

	// ── config UI ownership (board gear ⇄ our modal) ──
	let configOpen = $state(false);
	let editorOpen = $state(false);
	let editorSeedDate = $state<ISODate>(todayISO());
	$effect(() => {
		if (configuring) configOpen = true;
	});
	let prevOpen = false;
	$effect(() => {
		if (prevOpen && !configOpen) onConfigureDone?.();
		prevOpen = configOpen;
	});

	// ── per-placement config ──
	type HeatView = 'heatmap' | 'histogram' | 'line';
	type HeatSpan = 'month' | 'quarter' | 'year';
	const SPAN_DAYS: Record<HeatSpan, number> = { month: 35, quarter: 98, year: 371 };
	const SPAN_BUCKET: Record<HeatSpan, 'day' | 'week' | 'month'> = {
		month: 'day',
		quarter: 'week',
		year: 'month'
	};
	const trackerId = $derived(
		typeof ctx.config.trackerId === 'string' ? ctx.config.trackerId : undefined
	);
	const view = $derived<HeatView>(
		ctx.config.view === 'histogram' || ctx.config.view === 'line'
			? (ctx.config.view as HeatView)
			: 'heatmap'
	);
	const span = $derived<HeatSpan>(
		ctx.config.span === 'month' || ctx.config.span === 'year'
			? (ctx.config.span as HeatSpan)
			: 'quarter'
	);

	// ── the shared tracker ──
	const tracker = $derived(trackerId ? ctx.resolveTracker?.(trackerId) : undefined);
	const end = todayISO();
	const windowDays = $derived(SPAN_DAYS[span]);
	const isDerived = $derived(tracker?.source === 'derived');

	// `derived` source: the host computes the per-day series from the tracker's
	// ambient signal spec (reactive + cached; `undefined` while loading). `manual`
	// / `external` trackers read their stored `data.counts`.
	const derivedCounts = $derived(
		isDerived && trackerId && ctx.getTrackerSeries
			? ctx.getTrackerSeries(trackerId, addDays(end, -(windowDays - 1)), end)
			: undefined
	);
	const counts = $derived<Record<ISODate, number>>(
		tracker ? (isDerived ? (derivedCounts ?? {}) : tracker.data.counts) : {}
	);
	const editable = $derived(tracker?.source === 'manual' || tracker?.source === 'external');
	const canLog = $derived(tracker?.source === 'manual');
	const signalDef = $derived(
		tracker?.signal ? trackerSignalDef(tracker.signal.system, tracker.signal.metric) : undefined
	);
	const unit = $derived(tracker?.unit ?? signalDef?.unit ?? '');
	const colorKey = $derived(tracker?.color);
	const scale = $derived(colorScale(counts, tracker?.target));
	const mo = $derived(tracker ? momentum(counts, end, windowDays) : null);
	const todayVal = $derived(counts[end] ?? 0);
	const weeks = $derived(Math.ceil(windowDays / 7));
	const ser = $derived(tracker ? series(counts, end, windowDays, SPAN_BUCKET[span]) : []);

	const shape = $derived(shapeOf(size));
	// micro is always the "number + tap to log" tile; every other shape honors the
	// configured representation.
	const effView = $derived<HeatView | 'number'>(shape === 'micro' ? 'number' : view);

	function log() {
		if (canLog && trackerId && !editing) ctx.logTracker?.(trackerId);
	}
	function fmtVal(v: number): string {
		return Number.isInteger(v) ? `${v}` : v.toFixed(1);
	}
	const gapText = $derived.by(() => {
		if (!mo || !tracker) return '';
		if (mo.daysSinceLast == null) return `No ${tracker.name.toLowerCase()} logged yet`;
		if (mo.daysSinceLast === 0)
			return `Logged today${mo.currentStreak > 1 ? ` · ${mo.currentStreak}-day streak` : ''}`;
		return `Nothing in ${mo.daysSinceLast} day${mo.daysSinceLast === 1 ? '' : 's'}`;
	});
</script>

{#snippet grid(labels: boolean, pick: boolean)}
	<HeatmapGrid
		{counts}
		{scale}
		{colorKey}
		{end}
		mode="weeks"
		{weeks}
		{unit}
		{labels}
		onPick={pick && editable
			? (d: ISODate) => ((editorSeedDate = d), (editorOpen = true))
			: undefined}
	/>
{/snippet}

{#snippet body(axis: boolean, pick: boolean)}
	{#if effView === 'histogram'}
		<MiniBars series={ser} {colorKey} {unit} {axis} />
	{:else if effView === 'line'}
		<MiniLine series={ser} {colorKey} />
	{:else}
		{@render grid(axis, pick)}
	{/if}
{/snippet}

{#snippet titleRow(withValue: boolean)}
	<button
		type="button"
		class="flex min-w-0 flex-1 items-center gap-2 text-left"
		disabled={editing}
		onclick={() => onOpen?.()}
	>
		<span class="text-base leading-none">{tracker?.emoji ?? '📊'}</span>
		<span class="min-w-0 flex-1">
			<span class="block truncate font-display text-sm font-semibold tracking-tight">
				{tracker?.name ?? 'Tracker'}
			</span>
			{#if withValue && mo}
				<span class="block truncate text-[11px] text-muted-foreground">{gapText}</span>
			{/if}
		</span>
	</button>
{/snippet}

{#snippet logBtn(big: boolean)}
	{#if canLog}
		<button
			type="button"
			class="flex shrink-0 items-center justify-center rounded-lg border font-medium transition-colors hover:bg-muted/60 disabled:opacity-50 {big
				? 'gap-1 px-3 py-1.5 text-sm'
				: 'size-7'}"
			style="border-color: color-mix(in srgb, {baseColor(colorKey)} 40%, transparent)"
			disabled={editing}
			onclick={log}
			aria-label="Log one for today"
		>
			<Plus class="size-4" />{#if big}<span>Log{unit ? ` (${unit})` : ''}</span>{/if}
		</button>
	{/if}
{/snippet}

<div class="group relative flex h-full w-full flex-col overflow-hidden rounded-xl border p-3">
	{#if !ctx.resolveTracker}
		<div
			class="flex h-full flex-col items-center justify-center gap-1 text-center text-muted-foreground"
		>
			<BarChart3 class="size-5" />
			<p class="text-xs">Trackers aren't available here.</p>
		</div>
	{:else if tracker === undefined && trackerId}
		<!-- loading -->
		<div class="flex h-full items-center justify-center">
			<div class="size-8 animate-pulse rounded-full bg-muted/60"></div>
		</div>
	{:else if !tracker}
		<!-- unconfigured / deleted -->
		<button
			type="button"
			class="flex h-full flex-col items-center justify-center gap-2 text-center transition-colors hover:text-foreground"
			disabled={editing}
			onclick={() => (configOpen = true)}
		>
			<span class="flex size-9 items-center justify-center rounded-full bg-muted">
				<BarChart3 class="size-4 text-primary" />
			</span>
			<span class="text-xs font-medium">Set up a tracker</span>
			<span class="max-w-[85%] text-[11px] text-muted-foreground">
				Log something each day and watch it fill in.
			</span>
		</button>
	{:else if effView === 'number' || shape === 'micro'}
		<!-- micro: emoji + today's value, tap to +1 (self) -->
		<button
			type="button"
			class="flex h-full w-full flex-col items-center justify-center gap-0.5 text-center"
			disabled={editing}
			onclick={() => (canLog ? log() : onOpen?.())}
			aria-label={canLog ? 'Log one for today' : tracker.name}
		>
			<span class="text-lg leading-none">{tracker.emoji ?? '📊'}</span>
			<span
				class="font-display text-2xl font-semibold leading-none"
				style="color: {baseColor(colorKey)}"
			>
				{fmtVal(todayVal)}
			</span>
			<span class="truncate text-[10px] text-muted-foreground">{tracker.name}</span>
			{#if canLog}<span class="mt-0.5 text-[9px] text-muted-foreground">tap to +1</span>{/if}
		</button>
	{:else if shape === 'strip'}
		<!-- wide/banner: identity + today on the left, a compact view on the right -->
		<div class="flex h-full items-center gap-3">
			<div class="flex min-w-0 shrink-0 flex-col justify-center" style="max-width: 45%">
				{@render titleRow(true)}
				<div class="mt-1 flex items-baseline gap-1">
					<span
						class="font-display text-xl font-semibold leading-none"
						style="color: {baseColor(colorKey)}"
					>
						{fmtVal(todayVal)}
					</span>
					<span class="text-[10px] text-muted-foreground">{unit || 'today'}</span>
				</div>
			</div>
			<div class="min-h-0 min-w-0 flex-1 self-stretch py-0.5">
				{@render body(false, false)}
			</div>
			{@render logBtn(false)}
		</div>
	{:else if shape === 'rail'}
		<!-- tall/column: header, today, view fills the rest -->
		<div class="flex h-full flex-col gap-2">
			<div class="flex items-center gap-2">
				{@render titleRow(false)}
				{@render logBtn(false)}
			</div>
			<div class="flex items-baseline gap-1">
				<span
					class="font-display text-2xl font-semibold leading-none"
					style="color: {baseColor(colorKey)}"
				>
					{fmtVal(todayVal)}
				</span>
				<span class="text-[10px] text-muted-foreground">{unit || 'today'}</span>
			</div>
			<div class="min-h-0 w-full flex-1">{@render body(false, true)}</div>
			{#if mo}<p class="shrink-0 truncate text-[10px] text-muted-foreground">{gapText}</p>{/if}
		</div>
	{:else}
		<!-- card / rich -->
		<div class="flex h-full flex-col gap-2">
			<div class="flex items-center gap-2">
				{@render titleRow(false)}
				<span class="flex shrink-0 items-baseline gap-1">
					<span
						class="font-display text-xl font-semibold leading-none"
						style="color: {baseColor(colorKey)}"
					>
						{fmtVal(todayVal)}
					</span>
					<span class="text-[10px] text-muted-foreground">{unit || 'today'}</span>
				</span>
			</div>
			<div class="min-h-0 w-full flex-1">{@render body(shape === 'rich', true)}</div>
			<div class="flex shrink-0 items-center gap-2">
				<span class="flex min-w-0 flex-1 items-center gap-1.5 text-[11px] text-muted-foreground">
					{#if mo && mo.currentStreak > 1}
						<Flame class="size-3.5 shrink-0" style="color: {baseColor(colorKey)}" />
					{/if}
					<span class="truncate">{gapText}</span>
				</span>
				{#if editable}
					<button
						type="button"
						class="flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-[11px] transition-colors hover:bg-muted/60"
						disabled={editing}
						onclick={() => ((editorSeedDate = end), (editorOpen = true))}
						aria-label="Edit past days"
					>
						<Pencil class="size-3" /> Edit
					</button>
				{/if}
				{@render logBtn(shape === 'rich')}
			</div>
		</div>
	{/if}

	<!-- edit-mode gear affordance is provided by the board title pill; this is the
	     in-widget settings entry for the empty/edge cases -->
	{#if editing && tracker}
		<button
			type="button"
			class="absolute right-1.5 top-1.5 z-10 flex size-6 items-center justify-center rounded-md bg-background/70 text-muted-foreground opacity-0 backdrop-blur transition-opacity hover:text-foreground group-hover:opacity-100"
			onclick={() => (configOpen = true)}
			aria-label="Tracker settings"
		>
			<Settings2 class="size-3.5" />
		</button>
	{/if}
</div>

{#if editorOpen && trackerId && tracker}
	<HeatmapEditor
		bind:open={editorOpen}
		{ctx}
		{trackerId}
		name={tracker.name}
		unit={tracker.unit}
		{colorKey}
		seedDate={editorSeedDate}
	/>
{/if}

<HeatmapConfig
	bind:open={configOpen}
	{ctx}
	{trackerId}
	initial={ctx.config}
	onsave={(cfg) => onConfigChange?.({ ...cfg })}
/>
