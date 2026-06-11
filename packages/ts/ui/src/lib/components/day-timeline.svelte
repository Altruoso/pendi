<script lang="ts">
	import type { PlanBlock, EnergyPoint, WeatherEvent } from '@pendi/types';
	import { now, today, getLocalTimeZone } from '@internationalized/date';
	import {
		Sunrise,
		Sunset,
		Eye,
		EyeClosed,
		ChevronUp,
		ChevronDown,
		X,
		Plus,
		Cloud,
		CloudFog,
		CloudDrizzle,
		CloudRain,
		CloudRainWind,
		CloudSnow,
		CloudLightning,
		Wind
	} from '@lucide/svelte';
	import { cn } from '$lib/utils.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import { KIND_CLASS, ENERGY_BORDER, KIND_ICON, GOAL_ICON } from '$lib/internal/activity-style.js';
	import { lanePack } from '$lib/internal/lane-pack.js';
	import EnergyCurve from './energy-curve.svelte';

	let {
		blocks,
		energyCurve = [],
		date,
		wake,
		sleep,
		sunrise,
		sunset,
		now: showNow = false,
		weatherEvents = [],
		onEdit,
		onMove,
		onResize,
		onAdd,
		onRemove
	}: {
		blocks: PlanBlock[];
		energyCurve?: EnergyPoint[];
		/** ISO date (YYYY-MM-DD) this plan is for. */
		date: string;
		/** Wake time "HH:MM" — the day starts here; earlier hours are hidden. */
		wake?: string;
		/** Sleep time "HH:MM" — the day ends here; later hours are hidden. */
		sleep?: string;
		/** Predicted sunrise/sunset "HH:MM" for the day, marked on the timeline. */
		sunrise?: string;
		sunset?: string;
		/** Draw the current-time line when the date is today. */
		now?: boolean;
		/** Hourly weather stretches (drizzle, showers, gusty…) marked as bands. */
		weatherEvents?: WeatherEvent[];
		/** CRUD callbacks — when present, blocks become interactive (drag/edit/add). */
		onEdit?: (block: PlanBlock) => void;
		onMove?: (block: PlanBlock, startMin: number) => void;
		onResize?: (block: PlanBlock, startMin: number, durationMin: number) => void;
		onAdd?: (startMin: number) => void;
		/** Quick per-block remove (the × on each block) — removes from this day. */
		onRemove?: (block: PlanBlock) => void;
	} = $props();

	/** Reveal the hours before wake / after sleep (off by default). */
	let showEarly = $state(false);
	let showLate = $state(false);

	/** Vertical scale: how many pixels one minute of the day occupies. */
	const PX_PER_MIN = 1.5;
	const STEP = 15; // minutes between time markers
	const snap = (m: number) => Math.round(m / STEP) * STEP;

	const interactive = $derived(!!(onEdit || onMove || onResize || onAdd));

	// ── Weather bands: calm tints behind the day, one per forecast stretch ────
	const WX_HUE: Record<WeatherEvent['kind'], number> = {
		cloudy: 260,
		fog: 260,
		drizzle: 235,
		rain: 235,
		showers: 235,
		snow: 250,
		thunderstorm: 300,
		breezy: 150,
		gusty: 150
	};
	const WX_ICON: Record<WeatherEvent['kind'], typeof Cloud> = {
		cloudy: Cloud,
		fog: CloudFog,
		drizzle: CloudDrizzle,
		rain: CloudRain,
		showers: CloudRainWind,
		snow: CloudSnow,
		thunderstorm: CloudLightning,
		breezy: Wind,
		gusty: Wind
	};
	const clockMin = (s: string): number => {
		const [h, m] = s.split(':').map(Number);
		return h * 60 + m;
	};
	const wxSegs = $derived.by(() =>
		weatherEvents
			.map((w) => ({
				...w,
				s: Math.max(clockMin(w.startLocal), win.start),
				e: Math.min(clockMin(w.endLocal), win.end)
			}))
			.filter((w) => w.e - w.s >= 15)
	);
	/** Worst weather hiding in a collapsed region — surfaced on the toggle. */
	const WX_SEVERITY: WeatherEvent['kind'][] = [
		'thunderstorm',
		'snow',
		'showers',
		'rain',
		'drizzle',
		'fog',
		'gusty',
		'breezy',
		'cloudy'
	];
	const hiddenWx = (lo: number, hi: number): WeatherEvent | null => {
		const inRegion = weatherEvents.filter(
			(w) => Math.min(clockMin(w.endLocal), hi) - Math.max(clockMin(w.startLocal), lo) >= 15
		);
		if (!inRegion.length) return null;
		return inRegion.sort(
			(a, b) => WX_SEVERITY.indexOf(a.kind) - WX_SEVERITY.indexOf(b.kind)
		)[0];
	};


	const startMinute = (iso: string): number => {
		const m = /T(\d{2}):(\d{2})/.exec(iso);
		return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
	};
	const toMin = (hm: string | undefined): number | null => {
		const m = hm ? /^(\d{2}):(\d{2})$/.exec(hm) : null;
		return m ? Number(m[1]) * 60 + Number(m[2]) : null;
	};
	const hhmm = (min: number): string =>
		`${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

	const tz = getLocalTimeZone();
	const isToday = $derived(today(tz).toString() === date);
	const nowMin = $derived(isToday && showNow ? now(tz).hour * 60 + now(tz).minute : -1);

	const wakeMin = $derived(toMin(wake));
	const sleepMin = $derived(toMin(sleep));
	const sunriseMin = $derived(toMin(sunrise));
	const sunsetMin = $derived(toMin(sunset));

	const firstBlock = $derived(
		blocks.length ? Math.min(...blocks.map((b) => startMinute(b.start))) : 360
	);
	const lastBlock = $derived(
		blocks.length ? Math.max(...blocks.map((b) => startMinute(b.end))) : 1080
	);
	const dataStart = $derived.by(() => {
		const mins = [
			...energyCurve.map((p) => p.minutes),
			...blocks.map((b) => startMinute(b.start)),
			...(sunriseMin != null ? [sunriseMin] : []),
			...weatherEvents.map((w) => clockMin(w.startLocal))
		];
		return mins.length ? Math.max(0, Math.min(...mins)) : 0;
	});
	const dataEnd = $derived.by(() => {
		const mins = [
			...energyCurve.map((p) => p.minutes),
			...blocks.map((b) => startMinute(b.end)),
			...(sunsetMin != null ? [sunsetMin] : []),
			...(sleepMin != null ? [sleepMin] : []),
			...weatherEvents.map((w) => clockMin(w.endLocal))
		];
		return mins.length ? Math.min(1440, Math.max(...mins)) : 1080;
	});
	const collapsedLo = $derived(
		wakeMin != null ? Math.min(wakeMin, firstBlock) : Math.max(0, firstBlock - 30)
	);
	const collapsedHi = $derived(
		sleepMin != null ? Math.max(sleepMin, lastBlock) : Math.min(1440, lastBlock + 30)
	);
	const canShowEarly = $derived(dataStart < collapsedLo);
	const canShowLate = $derived(dataEnd > collapsedHi);

	const win = $derived.by(() => {
		if (blocks.length === 0) return { start: 360, end: 1380 };
		const lo = showEarly ? dataStart : collapsedLo;
		const hi = showLate ? dataEnd : collapsedHi;
		return { start: Math.floor(lo / STEP) * STEP, end: Math.ceil(hi / STEP) * STEP };
	});

	const earlyWx = $derived(showEarly ? null : hiddenWx(0, win.start));
	const lateWx = $derived(showLate ? null : hiddenWx(win.end, 1440));
	const totalPx = $derived((win.end - win.start) * PX_PER_MIN);
	const y = (min: number): number => (min - win.start) * PX_PER_MIN;

	const ticks = $derived.by(() => {
		const out: { min: number; isHour: boolean }[] = [];
		for (let m = win.start; m <= win.end; m += STEP) out.push({ min: m, isHour: m % 60 === 0 });
		return out;
	});

	type Mark = { min: number; Icon: typeof Sunrise; label: string; sun: boolean };
	const marks = $derived.by(() => {
		const all: Mark[] = [];
		if (sunriseMin != null)
			all.push({ min: sunriseMin, Icon: Sunrise, label: 'Sunrise', sun: true });
		if (wakeMin != null) all.push({ min: wakeMin, Icon: Eye, label: 'Wake', sun: false });
		if (sunsetMin != null) all.push({ min: sunsetMin, Icon: Sunset, label: 'Sunset', sun: true });
		if (sleepMin != null) all.push({ min: sleepMin, Icon: EyeClosed, label: 'Sleep', sun: false });
		return all.filter((m) => m.min >= win.start && m.min <= win.end);
	});

	const currentId = $derived.by(() => {
		if (nowMin < 0) return null;
		const cur = blocks.find((b) => startMinute(b.start) <= nowMin && nowMin < startMinute(b.end));
		return cur?.id ?? null;
	});
	const showNowLine = $derived(nowMin >= win.start && nowMin <= win.end);

	// Side-by-side columns for overlapping blocks (calendar day-view).
	const lanes = $derived(
		lanePack(blocks.map((b) => ({ start: startMinute(b.start), end: startMinute(b.end) })))
	);

	// ── Drag (move / resize), snapped to the 15-minute grid ──────────────────
	let drag = $state<null | {
		id: string;
		mode: 'move' | 'resize';
		baseStart: number;
		baseDur: number;
		pointerStartY: number;
		cur: number; // moved start (move) or new duration (resize)
		moved: boolean;
	}>(null);

	// Live start/end for a block, accounting for an in-progress drag.
	function span(block: PlanBlock): { s: number; e: number } {
		const s0 = startMinute(block.start);
		const dur0 = startMinute(block.end) - s0;
		if (drag?.id === block.id) {
			return drag.mode === 'move'
				? { s: drag.cur, e: drag.cur + dur0 }
				: { s: s0, e: s0 + drag.cur };
		}
		return { s: s0, e: s0 + dur0 };
	}

	// Touch needs intent disambiguation: the timeline fills the screen, so an
	// immediate drag would hijack every scroll attempt. Hold still ~350ms to
	// pick a block up; move first and the browser keeps the gesture as a
	// scroll; a quick tap still opens the editor. Mouse/pen drag immediately.
	const HOLD_MS = 350;
	const HOLD_SLOP_PX = 10;
	let pending: null | { block: PlanBlock; mode: 'move' | 'resize'; x: number; y: number } = null;
	let holdTimer: ReturnType<typeof setTimeout> | undefined;

	function clearPending() {
		clearTimeout(holdTimer);
		pending = null;
		window.removeEventListener('pointermove', onPendingMove);
		window.removeEventListener('pointerup', onPendingUp);
		window.removeEventListener('pointercancel', clearPending);
	}
	function onPendingMove(e: PointerEvent) {
		if (!pending) return;
		// Finger travelled before the hold matured → it's a scroll. Let go.
		if (Math.hypot(e.clientX - pending.x, e.clientY - pending.y) > HOLD_SLOP_PX) clearPending();
	}
	function onPendingUp() {
		// Released before the hold matured → a tap. Open the editor.
		const tapped = pending;
		clearPending();
		if (tapped && tapped.mode === 'move') onEdit?.(tapped.block);
	}
	/** While a touch-drag is live, native scrolling must stay out of it. */
	function blockScroll(ev: TouchEvent) {
		if (drag) ev.preventDefault();
	}

	function startDrag(e: PointerEvent, block: PlanBlock, mode: 'move' | 'resize') {
		if (!interactive) return;
		if (mode === 'resize' && !onResize) return;
		if (e.pointerType === 'touch') {
			if (pending || drag) return;
			pending = { block, mode, x: e.clientX, y: e.clientY };
			window.addEventListener('pointermove', onPendingMove, { passive: true });
			window.addEventListener('pointerup', onPendingUp);
			window.addEventListener('pointercancel', clearPending);
			holdTimer = setTimeout(() => {
				const armed = pending;
				clearPending();
				if (armed) engage(armed.y, armed.block, armed.mode, true);
			}, HOLD_MS);
			return;
		}
		e.preventDefault();
		engage(e.clientY, block, mode, false);
	}

	function engage(clientY: number, block: PlanBlock, mode: 'move' | 'resize', touch: boolean) {
		const s = startMinute(block.start);
		const dur = startMinute(block.end) - s;
		drag = {
			id: block.id,
			mode,
			baseStart: s,
			baseDur: dur,
			pointerStartY: clientY,
			cur: mode === 'move' ? s : dur,
			moved: false
		};
		window.addEventListener('pointermove', onDragMove);
		window.addEventListener('pointerup', onDragEnd);
		window.addEventListener('pointercancel', onDragEnd);
		if (touch) window.addEventListener('touchmove', blockScroll, { passive: false });
	}
	function onDragMove(e: PointerEvent) {
		if (!drag) return;
		const dy = e.clientY - drag.pointerStartY;
		if (Math.abs(dy) > 4) drag.moved = true;
		const deltaMin = dy / PX_PER_MIN;
		if (drag.mode === 'move') {
			drag.cur = Math.max(0, Math.min(1440 - drag.baseDur, snap(drag.baseStart + deltaMin)));
		} else {
			drag.cur = Math.max(STEP, snap(drag.baseDur + deltaMin));
		}
	}
	function onDragEnd() {
		window.removeEventListener('pointermove', onDragMove);
		window.removeEventListener('pointerup', onDragEnd);
		window.removeEventListener('pointercancel', onDragEnd);
		window.removeEventListener('touchmove', blockScroll);
		const d = drag;
		drag = null;
		if (!d) return;
		const block = blocks.find((b) => b.id === d.id);
		if (!block) return;
		if (!d.moved) {
			onEdit?.(block);
		} else if (d.mode === 'move') {
			onMove?.(block, d.cur);
		} else {
			onResize?.(block, d.baseStart, d.cur);
		}
	}

	function addAt(e: MouseEvent) {
		if (!onAdd || e.target !== e.currentTarget) return;
		const offsetY = (e as MouseEvent & { offsetY: number }).offsetY;
		onAdd(snap(win.start + offsetY / PX_PER_MIN));
	}

	// ── Add-rail: a thin strip on the right edge that adds at ANY time, even ──
	// over occupied slots (clicking a block opens edit, so overlapping events —
	// "a meeting during work" — need their own affordance).
	let railMin = $state<number | null>(null);
	function railMove(e: PointerEvent) {
		const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const m = snap(win.start + (e.clientY - rect.top) / PX_PER_MIN);
		railMin = Math.max(win.start, Math.min(win.end - STEP, m));
	}
	function railClick() {
		if (railMin != null) onAdd?.(railMin);
	}
</script>

{#if blocks.length === 0}
	<div class="border-border/70 rounded-xl border border-dashed p-8 text-center">
		<p class="text-muted-foreground text-sm">Your day is open.</p>
		<p class="mt-1 text-base font-medium">Let's shape something worth living.</p>
		{#if onAdd}
			<Button class="mt-4" size="sm" onclick={() => onAdd?.(snap(win.start + 180))}
				>Add an event</Button
			>
		{/if}
	</div>
{:else}
	{#if canShowEarly}
		<div class="mb-2 flex items-center justify-center gap-2">
			<Button
				variant="ghost"
				size="sm"
				class="h-7 gap-1.5 text-xs"
				onclick={() => (showEarly = !showEarly)}
			>
				{#if showEarly}<ChevronUp class="size-3.5" /> Hide early hours{:else}<ChevronDown
						class="size-3.5"
					/> Show early hours{/if}
			</Button>
			{#if earlyWx}
				{@const EarlyIcon = WX_ICON[earlyWx.kind]}
				<!-- Weather hiding before wake — visible without expanding. -->
				<span class="text-muted-foreground flex items-center gap-1 text-[10px]">
					<EarlyIcon class="size-3" />
					{earlyWx.label}
					{earlyWx.startLocal}–{earlyWx.endLocal}
				</span>
			{/if}
		</div>
	{/if}

	<div class="flex gap-2">
		<!-- Time axis: a marker every 15 minutes, labelled. -->
		<div class="relative w-11 shrink-0" style="height:{totalPx}px" aria-hidden="true">
			{#each ticks as t (t.min)}
				<span
					class={cn(
						'absolute right-1.5 -translate-y-1/2 text-[10px] tabular-nums',
						t.isHour ? 'text-muted-foreground font-medium' : 'text-muted-foreground/45'
					)}
					style="top:{y(t.min)}px"
				>
					{hhmm(t.min)}
				</span>
			{/each}
		</div>

		<div class="relative flex flex-1 gap-2" style="height:{totalPx}px">
			<!-- 15-minute gridlines. -->
			<div class="pointer-events-none absolute inset-0" aria-hidden="true">
				{#each ticks as t (t.min)}
					<div
						class={cn(
							'absolute inset-x-0 border-t',
							t.isHour ? 'border-border/60' : 'border-border/25'
						)}
						style="top:{y(t.min)}px"
					></div>
				{/each}
			</div>

			<!-- Weather stretches: tinted bands behind everything, label chip on top. -->
			{#each wxSegs as w (w.kind + w.startLocal)}
				{@const WxIcon = WX_ICON[w.kind]}
				<div
					class="pointer-events-none absolute inset-x-0"
					style="top:{y(w.s)}px; height:{Math.max(12, (w.e - w.s) * PX_PER_MIN)}px; background: oklch(0.62 0.08 {WX_HUE[w.kind]} / 0.07); border-left: 2px solid oklch(0.62 0.1 {WX_HUE[w.kind]} / 0.4)"
					title="{w.label} {w.startLocal}–{w.endLocal}"
				>
					<!-- Label sits on the left gutter — the right side belongs to blocks. -->
					<span
						class="text-muted-foreground bg-background/70 absolute top-1 left-1.5 z-10 flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] backdrop-blur-[2px]"
					>
						<WxIcon class="size-3" />
						{w.label}
					</span>
				</div>
			{/each}

			<!-- Energy rail. -->
			<div class="relative w-9 shrink-0">
				<div class="bg-muted/40 absolute inset-x-0 inset-y-0 rounded-full"></div>
				<EnergyCurve
					points={energyCurve}
					startMin={win.start}
					endMin={win.end}
					class="relative h-full"
				/>
			</div>

			<!-- Blocks, positioned by time and packed side-by-side when overlapping. -->
			<div class="relative flex-1">
				<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
				<div
					class={cn('absolute inset-y-0 left-0', onAdd ? 'right-4' : 'right-0')}
					class:cursor-copy={!!onAdd}
					onclick={addAt}
				>
				{#each blocks as block, i (block.id)}
					{@const Icon = block.category ? GOAL_ICON[block.category] : KIND_ICON[block.kind]}
					{@const sp = span(block)}
					{@const lane = lanes[i] ?? { col: 0, cols: 1 }}
					{@const missed = block.outcome === 'fail'}
					<article
						class={cn(
							'bg-card group absolute overflow-hidden rounded-lg border border-l-4 px-3 py-2 transition-colors',
							ENERGY_BORDER[block.energy],
							missed && 'opacity-55',
							block.id === currentId && 'ring-primary ring-2 ring-inset',
							drag?.id === block.id && 'z-20 scale-[1.02] shadow-lg ring-1 ring-primary/50',
							interactive &&
								'hover:ring-primary/40 cursor-grab select-none [-webkit-touch-callout:none] hover:ring-1 active:cursor-grabbing'
						)}
						style="top:{y(sp.s)}px; height:{Math.max(
							(sp.e - sp.s) * PX_PER_MIN - 4,
							32
						)}px; left:calc({(lane.col * 100) / lane.cols}% + 1px); width:calc({100 /
							lane.cols}% - 2px)"
						onpointerdown={(e) => startDrag(e, block, 'move')}
					>
						<div class="flex items-center gap-2">
							<span
								class={cn(
									'flex size-6 shrink-0 items-center justify-center rounded-md',
									KIND_CLASS[block.kind]
								)}
							>
								<Icon class="size-3.5" />
							</span>
							<span class="text-muted-foreground text-[11px] tabular-nums"
								>{hhmm(sp.s)}–{hhmm(sp.e)}</span
							>
							<h3 class={cn('truncate text-sm font-medium', missed && 'line-through')}>
								{block.title}
							</h3>
							<span class="ml-auto flex shrink-0 items-center gap-1">
								{#if block.outcome}
									<span
										class={cn(
											'rounded-full px-2 py-0.5 text-[11px] font-medium',
											missed
												? 'bg-muted text-muted-foreground'
												: 'bg-primary/10 text-primary'
										)}
									>
										{missed ? 'skipped' : 'done'}
									</span>
								{/if}
								{#if block.interest && block.interest.toLowerCase() !== block.title.toLowerCase()}
									<span
										class="bg-muted text-muted-foreground rounded-full px-2 py-0.5 text-[11px] capitalize"
									>
										{block.interest}
									</span>
								{/if}
								{#if onRemove}
									<button
										type="button"
										class="text-muted-foreground hover:bg-destructive/10 hover:text-destructive pointer-coarse:opacity-100 flex size-5 items-center justify-center rounded opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100"
										aria-label="Remove {block.title} from this day"
										title="Remove from this day"
										onpointerdown={(e) => e.stopPropagation()}
										onclick={(e) => {
											e.stopPropagation();
											onRemove?.(block);
										}}
									>
										<X class="size-3.5" />
									</button>
								{/if}
							</span>
						</div>
						{#if lane.cols < 2}
							<p class="text-foreground/75 mt-1 line-clamp-2 text-sm leading-snug">
								{block.recommendation}
							</p>
						{/if}
						{#if interactive && onResize}
							<!-- svelte-ignore a11y_no_static_element_interactions -->
							<div
								class="absolute inset-x-0 bottom-0 h-2 cursor-ns-resize"
								onpointerdown={(e) => {
									e.stopPropagation();
									startDrag(e, block, 'resize');
								}}
							></div>
						{/if}
					</article>
				{/each}
				</div>

				{#if onAdd}
					<!-- Hover indicator for the add-rail: a line + time chip at the snapped slot. -->
					{#if railMin != null}
						<div
							class="border-primary/50 pointer-events-none absolute inset-x-0 z-30 border-t border-dashed"
							style="top:{y(railMin)}px"
						>
							<span
								class="bg-primary text-primary-foreground absolute -top-2.5 right-4 flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-medium tabular-nums"
							>
								<Plus class="size-2.5" />
								{hhmm(railMin)}
							</span>
						</div>
					{/if}
					<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
					<div
						class="hover:bg-primary/10 absolute inset-y-0 right-0 z-30 w-4 cursor-copy rounded-sm transition-colors"
						title="Add an event here (works over busy time too)"
						onpointermove={railMove}
						onpointerleave={() => (railMin = null)}
						onclick={railClick}
					></div>
				{/if}
			</div>

			<!-- Sunrise/sunset + wake/sleep markers. -->
			{#each marks as m (m.label)}
				{@const Icon = m.Icon}
				<div
					class={cn(
						'pointer-events-none absolute inset-x-0 z-[5] border-t border-dashed',
						m.sun ? 'border-amber-400/60' : 'border-foreground/30'
					)}
					style="top:{y(m.min)}px"
				>
					<span
						class={cn(
							'bg-background absolute -top-2.5 left-0 flex items-center gap-1 rounded px-1 text-[10px] font-medium',
							m.sun ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground'
						)}
					>
						<Icon class="size-3" />
						{m.label}
						{hhmm(m.min)}
					</span>
				</div>
			{/each}

			<!-- Current time line. -->
			{#if showNowLine}
				<div
					class="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-primary"
					style="top:{y(nowMin)}px"
					aria-label="Current time"
				>
					<span class="bg-primary absolute -top-[5px] -left-1 size-2 rounded-full"></span>
				</div>
			{/if}
		</div>
	</div>

	{#if canShowLate}
		<div class="mt-2 flex items-center justify-center gap-2">
			<Button
				variant="ghost"
				size="sm"
				class="h-7 gap-1.5 text-xs"
				onclick={() => (showLate = !showLate)}
			>
				{#if showLate}<ChevronUp class="size-3.5" /> Hide late hours{:else}<ChevronDown
						class="size-3.5"
					/> Show late hours{/if}
			</Button>
			{#if lateWx}
				{@const LateIcon = WX_ICON[lateWx.kind]}
				<!-- Weather hiding after sleep — visible without expanding. -->
				<span class="text-muted-foreground flex items-center gap-1 text-[10px]">
					<LateIcon class="size-3" />
					{lateWx.label}
					{lateWx.startLocal}–{lateWx.endLocal}
				</span>
			{/if}
		</div>
	{/if}
{/if}
