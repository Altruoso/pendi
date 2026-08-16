<script lang="ts" module>
	import {
		DAY,
		wrapDay,
		timeToMinutes as coreTimeToMinutes,
		minutesToTime as coreMinutesToTime,
		formatSpan as coreFormatSpan,
		formatClock,
		dialPolar,
		dialArc,
		dialPointerToMinutes,
		dialKeyDelta,
		DIAL_HANDLE_FOCUS
	} from './dial-core.js';

	// The canonical time helpers live in dial-core (shared by every dial);
	// re-exported here so existing imports keep working.
	export const timeToMinutes = coreTimeToMinutes;
	export const minutesToTime = coreMinutesToTime;
	export const formatSpan = coreFormatSpan;
</script>

<script lang="ts">
	import { cn } from '$lib/utils.js';
	import DialTicks from './dial-ticks.svelte';

	/**
	 * Wake and sleep as one draggable 24h clock instead of two disconnected time
	 * boxes. The shaded arc is the span between the handles (by default the awake
	 * window), and the centre reports its length so the user never does the math.
	 * A little pleasurable effort shaping the day makes the plan feel owned. Two
	 * canonical "HH:mm" values in, `onChange` out; fully keyboard operable. All
	 * geometry + drag mechanics come from dial-core, shared with every dial.
	 */
	let {
		start,
		end,
		onChange,
		minuteStep = 15,
		size = 240,
		startLabel = 'Wake',
		endLabel = 'Sleep',
		showSpan = true,
		showTimes = true,
		hour12 = false,
		disabled = false,
		'aria-label': ariaLabel,
		class: className
	}: {
		start: string;
		end: string;
		onChange?: (v: { start: string; end: string }) => void;
		minuteStep?: number;
		size?: number;
		startLabel?: string;
		endLabel?: string;
		showSpan?: boolean;
		/** Live formatted time caption under the dial, so exact times stay
		 *  readable without a second typed control alongside. */
		showTimes?: boolean;
		/** Display format only — the bound values stay canonical "HH:mm" 24h. */
		hour12?: boolean;
		disabled?: boolean;
		'aria-label'?: string;
		class?: string;
	} = $props();

	const cx = $derived(size / 2);
	const cy = $derived(size / 2);
	const R = $derived(size / 2 - 24);

	const startMin = $derived(timeToMinutes(start));
	const endMin = $derived(timeToMinutes(end));
	const span = $derived(wrapDay(endMin - startMin));

	const polar = (r: number, min: number) => dialPolar(size, r, min);
	const arc = (r: number, a: number, b: number) => dialArc(size, r, a, b);

	let svgEl = $state<SVGSVGElement | null>(null);
	let dragging = $state<null | 'start' | 'end'>(null);

	function emit(which: 'start' | 'end', min: number) {
		if (which === 'start') onChange?.({ start: minutesToTime(min), end });
		else onChange?.({ start, end: minutesToTime(min) });
	}

	function onDown(which: 'start' | 'end', e: PointerEvent) {
		if (disabled) return;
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
	function onKey(which: 'start' | 'end', e: KeyboardEvent) {
		if (disabled) return;
		const d = dialKeyDelta(e, minuteStep);
		if (!d) return;
		e.preventDefault();
		const cur = which === 'start' ? startMin : endMin;
		emit(which, wrapDay(cur + d));
	}

	const startPos = $derived(polar(R, startMin));
	const endPos = $derived(polar(R, endMin));
</script>

<div class={cn('inline-flex touch-none flex-col items-center', className)}>
	<svg
		bind:this={svgEl}
		viewBox="0 0 {size} {size}"
		width={size}
		height={size}
		role="group"
		aria-label={ariaLabel ?? 'Wake and sleep times'}
		class="max-w-full overflow-visible"
	>
		<circle {cx} {cy} r={R + 14} class="fill-card stroke-border" stroke-width="1.5" />

		<!-- Full ring track + the shaded span arc. -->
		<path
			d={arc(R, 0, DAY - 0.01)}
			class="stroke-muted/60"
			fill="none"
			stroke-width="12"
			stroke-linecap="round"
		/>
		<!-- The span arc and both handles draw the MARK, not the raw accent: they
		     are solid strokes on this dial's `fill-card` face, which is a 3:1
		     graphical relationship the raw accent did not pay (2.89 on the shipped
		     default, 2.03 on Sand + Honey). -->
		<path
			d={arc(R, startMin, endMin)}
			class="stroke-primary-mark"
			fill="none"
			stroke-width="12"
			stroke-linecap="round"
		/>

		<!-- Ticks after the arcs: SVG paints in document order, and the 12px
		     strokes sit right on the tick/numeral radius, so drawn earlier the
		     dashes and hour numbers vanish under the ring. -->
		<DialTicks {size} {R} />

		{#if showSpan}
			<text
				x={cx}
				y={cy - 2}
				text-anchor="middle"
				dominant-baseline="central"
				class="fill-foreground text-2xl font-semibold"
			>
				{formatSpan(span)}
			</text>
			<text
				x={cx}
				y={cy + 20}
				text-anchor="middle"
				class="fill-muted-foreground text-[10px] tracking-wider uppercase"
			>
				{startLabel} to {endLabel}
			</text>
		{/if}

		<!-- Handles: pointer-draggable and keyboard-nudgeable. -->
		<circle
			cx={startPos[0]}
			cy={startPos[1]}
			r="11"
			tabindex={disabled ? -1 : 0}
			role="slider"
			aria-label={startLabel}
			aria-valuemin={0}
			aria-valuemax={DAY - 1}
			aria-valuenow={startMin}
			aria-valuetext={formatClock(start, hour12)}
			class={cn('fill-card stroke-primary-mark cursor-grab', DIAL_HANDLE_FOCUS)}
			stroke-width="2.5"
			onpointerdown={(e) => onDown('start', e)}
			onpointermove={onMove}
			onpointerup={onUp}
			onpointercancel={onUp}
			onkeydown={(e) => onKey('start', e)}
		/>
		<circle
			cx={endPos[0]}
			cy={endPos[1]}
			r="11"
			tabindex={disabled ? -1 : 0}
			role="slider"
			aria-label={endLabel}
			aria-valuemin={0}
			aria-valuemax={DAY - 1}
			aria-valuenow={endMin}
			aria-valuetext={formatClock(end, hour12)}
			class={cn('fill-card stroke-primary-mark cursor-grab', DIAL_HANDLE_FOCUS)}
			stroke-width="2.5"
			onpointerdown={(e) => onDown('end', e)}
			onpointermove={onMove}
			onpointerup={onUp}
			onpointercancel={onUp}
			onkeydown={(e) => onKey('end', e)}
		/>
	</svg>
	{#if showTimes}
		<!-- The exact times, live, in the user's clock format — the dial is the
		     one control, so its numbers must be readable without a second field. -->
		<p class="mt-2 text-center text-sm text-muted-foreground" aria-hidden="true">
			<span class="font-medium text-foreground">{startLabel}</span>
			{formatClock(start, hour12)}
			<span class="px-1 text-border">·</span>
			<span class="font-medium text-foreground">{endLabel}</span>
			{formatClock(end, hour12)}
		</p>
	{/if}
</div>
