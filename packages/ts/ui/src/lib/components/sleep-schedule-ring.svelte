<script lang="ts">
	import { cn } from '$lib/utils.js';
	import { timeToMinutes, minutesToTime, formatSpan } from './clock-range-dial.svelte';

	const DAY = 1440;

	/**
	 * The device-free sleep graph: a 24h ring that draws the night as ONE soft
	 * crescent from sleep to wake (overnight-aware — a night crossing midnight is
	 * still a single continuous arc), with a live "7h 30m in bed" centre readout.
	 * Composes the clock-range-dial's time math (canonical "HH:mm" in/out) and
	 * mirrors its drag + keyboard slider mechanics, adding what a night needs: a
	 * soft target band (the stretch of ring that would hold `targetMin` ending at
	 * wake) and a warm caption comparing the night to that target. The target is
	 * a gentle guide, never a red or failing state. Generic: the caller computes
	 * `targetMin` however it likes; nothing here knows about profiles or engines.
	 */
	// 'aria-label' is renamed to ariaLabel and rendered on the svg; the rule can't see through the rename.
	// eslint-disable-next-line svelte/no-unused-props
	let {
		sleep,
		wake,
		onChange,
		targetMin,
		interactive = true,
		minuteStep = 15,
		size = 250,
		sleepLabel = 'Sleep',
		wakeLabel = 'Wake',
		hour12 = false,
		'aria-label': ariaLabel = 'Sleep and wake times',
		class: className
	}: {
		/** Usual bedtime, canonical "HH:mm" (24h). */
		sleep: string;
		/** Usual wake time, canonical "HH:mm" (24h). */
		wake: string;
		onChange?: (v: { sleep: string; wake: string }) => void;
		/** Nightly target in minutes (e.g. an age-derived need). Optional — without
		 *  it the ring simply reports the night's length, no band, no caption. */
		targetMin?: number;
		/** `false` renders a read-only ring: no handles, same crescent + readout. */
		interactive?: boolean;
		minuteStep?: number;
		size?: number;
		sleepLabel?: string;
		wakeLabel?: string;
		/** Display format only — the bound values stay canonical "HH:mm" 24h. */
		hour12?: boolean;
		'aria-label'?: string;
		class?: string;
	} = $props();

	/** "23:30" → "11:30 PM" when hour12 display is on; canonical otherwise. */
	function fmtClock(t: string): string {
		if (!hour12) return t;
		const min = timeToMinutes(t);
		const h = Math.floor(min / 60);
		const m = min % 60;
		const meridiem = h < 12 ? 'AM' : 'PM';
		const h12 = h % 12 === 0 ? 12 : h % 12;
		return `${h12}:${String(m).padStart(2, '0')} ${meridiem}`;
	}

	const cx = $derived(size / 2);
	const cy = $derived(size / 2);
	const R = $derived(size / 2 - 24);

	const sleepMin = $derived(timeToMinutes(sleep));
	const wakeMin = $derived(timeToMinutes(wake));
	/** The night's length: forward from sleep to wake, wrapping across midnight. */
	const span = $derived((((wakeMin - sleepMin) % DAY) + DAY) % DAY);

	function polar(r: number, min: number): [number, number] {
		const a = (min / DAY) * Math.PI * 2 - Math.PI / 2;
		return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
	}
	function arc(r: number, a: number, b: number): string {
		const [x1, y1] = polar(r, a);
		const [x2, y2] = polar(r, b);
		const sweep = (((b - a) % DAY) + DAY) % DAY;
		const large = sweep > DAY / 2 ? 1 : 0;
		return `M ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2}`;
	}

	let svgEl = $state<SVGSVGElement | null>(null);
	let dragging = $state<null | 'sleep' | 'wake'>(null);

	function pointerToMinutes(e: PointerEvent): number {
		if (!svgEl) return 0;
		const rect = svgEl.getBoundingClientRect();
		const x = ((e.clientX - rect.left) / rect.width) * size;
		const y = ((e.clientY - rect.top) / rect.height) * size;
		let a = Math.atan2(y - cy, x - cx) + Math.PI / 2;
		if (a < 0) a += Math.PI * 2;
		const m = Math.round(((a / (Math.PI * 2)) * DAY) / minuteStep) * minuteStep;
		return ((m % DAY) + DAY) % DAY;
	}

	function emit(which: 'sleep' | 'wake', min: number) {
		if (which === 'sleep') onChange?.({ sleep: minutesToTime(min), wake });
		else onChange?.({ sleep, wake: minutesToTime(min) });
	}

	function onDown(which: 'sleep' | 'wake', e: PointerEvent) {
		if (!interactive) return;
		e.preventDefault();
		(e.currentTarget as Element).setPointerCapture(e.pointerId);
		dragging = which;
	}
	function onMove(e: PointerEvent) {
		if (!dragging) return;
		emit(dragging, pointerToMinutes(e));
	}
	function onUp() {
		dragging = null;
	}
	function onKey(which: 'sleep' | 'wake', e: KeyboardEvent) {
		if (!interactive) return;
		const cur = which === 'sleep' ? sleepMin : wakeMin;
		let d = 0;
		if (e.key === 'ArrowUp' || e.key === 'ArrowRight') d = minuteStep;
		else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') d = -minuteStep;
		if (d) {
			e.preventDefault();
			emit(which, (((cur + d) % DAY) + DAY) % DAY);
		}
	}

	const ticks = $derived(Array.from({ length: 24 }, (_, h) => h));
	const sleepPos = $derived(polar(R, sleepMin));
	const wakePos = $derived(polar(R, wakeMin));
	// The soft target band: the stretch of night that would hold `targetMin`,
	// anchored to end at wake — so the band's far edge shows roughly where
	// falling asleep would land the whole target. A guide, not a grade.
	const bandStart = $derived(
		targetMin != null ? (((wakeMin - targetMin) % DAY) + DAY) % DAY : null
	);
	// A little moon riding the middle of the night, just inside the crescent.
	const moonPos = $derived(polar(R - 26, (sleepMin + span / 2) % DAY));

	// The warm read on the night vs the target. Encouraging in every branch —
	// more rest is never scolded and less is never a failure.
	const targetCaption = $derived.by(() => {
		if (targetMin == null || span === 0) return null;
		const t = formatSpan(targetMin);
		const diff = span - targetMin;
		if (Math.abs(diff) <= 20) return `Right around your ${t}. Nice and steady.`;
		if (diff > 90) return `Well past your ${t}. Enjoy the slow mornings.`;
		if (diff > 0) return `A bit past your ${t}. Rest is never wasted.`;
		if (diff >= -45) return `Just shy of your ${t}. Close.`;
		return `${formatSpan(-diff)} under your ${t}. More is there whenever you want it.`;
	});
</script>

<!-- touch-none only while draggable: a read-only ring must never be a
     scroll dead-zone under a phone thumb. -->
<div class={cn('inline-flex flex-col items-center', interactive && 'touch-none', className)}>
	<svg
		bind:this={svgEl}
		viewBox="0 0 {size} {size}"
		width={size}
		height={size}
		role="group"
		aria-label={ariaLabel}
		class="max-w-full overflow-visible"
	>
		<circle {cx} {cy} r={R + 14} class="fill-card stroke-border" stroke-width="1.5" />

		{#each ticks as h (h)}
			{@const outer = R + 14}
			{@const inner = h % 6 === 0 ? R + 6 : R + 10}
			{@const [x1, y1] = polar(outer, h * 60)}
			{@const [x2, y2] = polar(inner, h * 60)}
			<line
				{x1}
				{y1}
				{x2}
				{y2}
				class={h % 6 === 0 ? 'stroke-muted-foreground' : 'stroke-border'}
				stroke-width={h % 6 === 0 ? 1.5 : 1}
			/>
			{#if h % 6 === 0}
				{@const [lx, ly] = polar(R - 6, h * 60)}
				<text
					x={lx}
					y={ly}
					text-anchor="middle"
					dominant-baseline="central"
					class="fill-muted-foreground text-[9px]"
				>
					{h === 0 ? '0' : h}
				</text>
			{/if}
		{/each}

		<!-- Full ring track, the soft target band beneath, then the night. -->
		<path
			d={arc(R, 0, DAY - 0.01)}
			class="stroke-muted/60"
			fill="none"
			stroke-width="12"
			stroke-linecap="round"
		/>
		{#if bandStart != null}
			<path
				d={arc(R, bandStart, wakeMin)}
				class="stroke-primary/20"
				fill="none"
				stroke-width="12"
				stroke-linecap="round"
			/>
		{/if}
		{#if span > 0}
			<path
				d={arc(R, sleepMin, wakeMin)}
				class="stroke-primary"
				fill="none"
				stroke-width="13"
				stroke-linecap="round"
			/>
			<!-- A small moon riding mid-night, marking the crescent as sleep. -->
			<g transform="translate({moonPos[0] - 8} {moonPos[1] - 8}) scale(0.66)" aria-hidden="true">
				<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" fill="var(--primary)" opacity="0.45" />
			</g>
		{/if}

		<!-- Centre readout: the night's length, no math left to the user. -->
		<text
			x={cx}
			y={cy - 2}
			text-anchor="middle"
			dominant-baseline="central"
			class="fill-foreground text-2xl font-semibold tabular-nums"
		>
			{formatSpan(span)}
		</text>
		<text
			x={cx}
			y={cy + 20}
			text-anchor="middle"
			class="fill-muted-foreground text-[10px] tracking-wider uppercase"
		>
			in bed
		</text>

		{#if interactive}
			<!-- Handles: pointer-draggable and keyboard-nudgeable. Each carries an
			     oversized invisible hit circle so the touch target clears 44px; the
			     keyboard path lives on the inner role="slider" circle. -->
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<g
				onpointerdown={(e) => onDown('sleep', e)}
				onpointermove={onMove}
				onpointerup={onUp}
				onpointercancel={onUp}
			>
				<circle cx={sleepPos[0]} cy={sleepPos[1]} r="22" fill="transparent" />
				<circle
					cx={sleepPos[0]}
					cy={sleepPos[1]}
					r="11"
					tabindex={0}
					role="slider"
					aria-label={sleepLabel}
					aria-valuemin={0}
					aria-valuemax={DAY - 1}
					aria-valuenow={sleepMin}
					aria-valuetext={fmtClock(sleep)}
					class="fill-card stroke-primary cursor-grab outline-none focus-visible:ring-4 focus-visible:ring-[var(--ring)]/40"
					stroke-width="2.5"
					onkeydown={(e) => onKey('sleep', e)}
				/>
			</g>
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<g
				onpointerdown={(e) => onDown('wake', e)}
				onpointermove={onMove}
				onpointerup={onUp}
				onpointercancel={onUp}
			>
				<circle cx={wakePos[0]} cy={wakePos[1]} r="22" fill="transparent" />
				<circle
					cx={wakePos[0]}
					cy={wakePos[1]}
					r="11"
					tabindex={0}
					role="slider"
					aria-label={wakeLabel}
					aria-valuemin={0}
					aria-valuemax={DAY - 1}
					aria-valuenow={wakeMin}
					aria-valuetext={fmtClock(wake)}
					class="fill-card stroke-primary cursor-grab outline-none focus-visible:ring-4 focus-visible:ring-[var(--ring)]/40"
					stroke-width="2.5"
					onkeydown={(e) => onKey('wake', e)}
				/>
			</g>
		{:else if span > 0}
			<!-- Read-only: quiet endpoint dots instead of handles. -->
			<circle
				cx={sleepPos[0]}
				cy={sleepPos[1]}
				r="4.5"
				class="fill-card stroke-primary"
				stroke-width="2"
			/>
			<circle
				cx={wakePos[0]}
				cy={wakePos[1]}
				r="4.5"
				class="fill-card stroke-primary"
				stroke-width="2"
			/>
		{/if}
	</svg>

	<!-- The exact times, live, in the user's clock format — the ring is the one
	     control, so its numbers must stay readable without a second field.
	     Hidden from AT only while the slider handles carry aria-valuetext; in
	     read-only mode this caption IS the accessible source of the times. -->
	<p
		class="mt-2 text-center text-sm text-muted-foreground"
		aria-hidden={interactive ? 'true' : undefined}
	>
		<span class="font-medium text-foreground">{sleepLabel}</span>
		{fmtClock(sleep)}
		<span class="px-1 text-border">·</span>
		<span class="font-medium text-foreground">{wakeLabel}</span>
		{fmtClock(wake)}
	</p>
	{#if targetCaption}
		<p class="mt-1 max-w-[28ch] text-center text-xs text-muted-foreground">{targetCaption}</p>
	{/if}
</div>
