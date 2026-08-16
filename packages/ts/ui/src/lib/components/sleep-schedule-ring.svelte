<script lang="ts">
	import { cn } from '$lib/utils.js';
	import {
		DAY,
		wrapDay,
		timeToMinutes,
		minutesToTime,
		formatSpan,
		formatClock,
		dialPolar,
		dialArc,
		dialPointerToMinutes,
		dialKeyDelta,
		DIAL_HANDLE_FOCUS
	} from './dial-core.js';
	import DialTicks from './dial-ticks.svelte';

	/**
	 * The device-free sleep graph: a 24h ring that draws the night as ONE soft
	 * crescent from sleep to wake (overnight-aware — a night crossing midnight is
	 * still a single continuous arc), with a live "7h 30m in bed" centre readout.
	 * Delegates all time math, geometry and drag/keyboard slider mechanics to
	 * dial-core (shared with the clock-range-dial, so the dials never drift
	 * apart), adding what a night needs: a soft target band (the stretch of ring
	 * that would hold `targetMin` ending at wake) and a warm caption comparing
	 * the night to that target. The target is a gentle guide, never a red or
	 * failing state. Generic: the caller computes `targetMin` however it likes;
	 * nothing here knows about profiles or engines.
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

	const cx = $derived(size / 2);
	const cy = $derived(size / 2);
	const R = $derived(size / 2 - 24);

	const sleepMin = $derived(timeToMinutes(sleep));
	const wakeMin = $derived(timeToMinutes(wake));
	/** The night's length: forward from sleep to wake, wrapping across midnight. */
	const span = $derived(wrapDay(wakeMin - sleepMin));

	const polar = (r: number, min: number) => dialPolar(size, r, min);
	const arc = (r: number, a: number, b: number) => dialArc(size, r, a, b);

	let svgEl = $state<SVGSVGElement | null>(null);
	let dragging = $state<null | 'sleep' | 'wake'>(null);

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
		emit(dragging, dialPointerToMinutes(svgEl, size, minuteStep, e));
	}
	function onUp() {
		dragging = null;
	}
	function onKey(which: 'sleep' | 'wake', e: KeyboardEvent) {
		if (!interactive) return;
		const d = dialKeyDelta(e, minuteStep);
		if (!d) return;
		e.preventDefault();
		const cur = which === 'sleep' ? sleepMin : wakeMin;
		emit(which, wrapDay(cur + d));
	}

	const sleepPos = $derived(polar(R, sleepMin));
	const wakePos = $derived(polar(R, wakeMin));
	// The soft target band: the stretch of night that would hold `targetMin`,
	// anchored to end at wake — so the band's far edge shows roughly where
	// falling asleep would land the whole target. A guide, not a grade.
	const bandStart = $derived(targetMin != null ? wrapDay(wakeMin - targetMin) : null);
	// A little moon riding the middle of the night, just inside the crescent.
	const moonPos = $derived(polar(R - 26, wrapDay(sleepMin + span / 2)));

	/** A gap as "50m" / "1h 30m" — never a stopwatch-y "0h 50m" in a caption
	 *  meant to read like a person. */
	function formatGap(min: number): string {
		const h = Math.floor(min / 60);
		const m = min % 60;
		if (h === 0) return `${m}m`;
		return m ? `${h}h ${m}m` : `${h}h`;
	}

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
		return `${formatGap(-diff)} under your ${t}. More is there whenever you want it.`;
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
		<!-- Every full-alpha accent stroke in this dial — the night crescent below,
		     the drag handles and the endpoint dots — draws the MARK. Their ground
		     is `fill-card`, and the raw accent is a solid stroke on it, so each is
		     a graphical object owing 3:1 there: raw it measured 2.89 on the shipped
		     Dawn + Clementine default and 2.03 on Sand + Honey, where an 11px drag
		     handle was very nearly invisible against its own card. The `/20` band
		     above stays raw on purpose — a 20% wash is not a mark, and its legibility
		     is a question about the composited colour, not about this token. -->
		{#if span > 0}
			<path
				d={arc(R, sleepMin, wakeMin)}
				class="stroke-primary-mark"
				fill="none"
				stroke-width="13"
				stroke-linecap="round"
			/>
			<!-- A small moon riding mid-night, marking the crescent as sleep. -->
			<g transform="translate({moonPos[0] - 8} {moonPos[1] - 8}) scale(0.66)" aria-hidden="true">
				<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" fill="var(--primary-mark)" opacity="0.45" />
			</g>
		{/if}

		<!-- Ticks after the arcs: SVG paints in document order, and the 13px
		     crescent sits right on the tick/numeral radius, so drawn earlier the
		     dashes and hour numbers vanish under the night. -->
		<DialTicks {size} {R} />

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
					aria-valuetext={formatClock(sleep, hour12)}
					class={cn('fill-card stroke-primary-mark cursor-grab', DIAL_HANDLE_FOCUS)}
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
					aria-valuetext={formatClock(wake, hour12)}
					class={cn('fill-card stroke-primary-mark cursor-grab', DIAL_HANDLE_FOCUS)}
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
				class="fill-card stroke-primary-mark"
				stroke-width="2"
			/>
			<circle
				cx={wakePos[0]}
				cy={wakePos[1]}
				r="4.5"
				class="fill-card stroke-primary-mark"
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
		{formatClock(sleep, hour12)}
		<span class="px-1 text-border">·</span>
		<span class="font-medium text-foreground">{wakeLabel}</span>
		{formatClock(wake, hour12)}
	</p>
	{#if targetCaption}
		<p class="mt-1 max-w-[28ch] text-center text-xs text-muted-foreground">{targetCaption}</p>
	{/if}
</div>
