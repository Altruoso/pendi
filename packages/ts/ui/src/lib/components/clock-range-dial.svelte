<script lang="ts" module>
	const DAY = 1440;

	/** "HH:mm" (24h) -> minutes since midnight; tolerant of bad input. */
	export function timeToMinutes(hhmm: string): number {
		const [h, m] = (hhmm ?? '').split(':').map((n) => Number.parseInt(n, 10));
		if (Number.isNaN(h)) return 0;
		return (((h * 60 + (m || 0)) % DAY) + DAY) % DAY;
	}

	/** Minutes since midnight -> "HH:mm" (24h, canonical). */
	export function minutesToTime(min: number): string {
		const t = ((Math.round(min) % DAY) + DAY) % DAY;
		const h = Math.floor(t / 60);
		const m = t % 60;
		return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
	}

	/** Forward span start -> end, wrapping across midnight, as "16h" / "7h 30m". */
	export function formatSpan(min: number): string {
		const t = ((min % DAY) + DAY) % DAY;
		const h = Math.floor(t / 60);
		const m = t % 60;
		return m ? `${h}h ${m}m` : `${h}h`;
	}
</script>

<script lang="ts">
	import { cn } from '$lib/utils.js';

	/**
	 * Wake and sleep as one draggable 24h clock instead of two disconnected time
	 * boxes. The shaded arc is the span between the handles (by default the awake
	 * window), and the centre reports its length so the user never does the math.
	 * A little pleasurable effort shaping the day makes the plan feel owned. Two
	 * canonical "HH:mm" values in, `onChange` out; fully keyboard operable.
	 */
	// eslint-disable-next-line svelte/no-unused-props -- false positive on the quoted 'aria-label' key (used as ariaLabel below)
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

	const startMin = $derived(timeToMinutes(start));
	const endMin = $derived(timeToMinutes(end));
	const span = $derived((((endMin - startMin) % DAY) + DAY) % DAY);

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
	let dragging = $state<null | 'start' | 'end'>(null);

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
		emit(dragging, pointerToMinutes(e));
	}
	function onUp() {
		dragging = null;
	}
	function onKey(which: 'start' | 'end', e: KeyboardEvent) {
		if (disabled) return;
		const cur = which === 'start' ? startMin : endMin;
		let d = 0;
		if (e.key === 'ArrowUp' || e.key === 'ArrowRight') d = minuteStep;
		else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') d = -minuteStep;
		if (d) {
			e.preventDefault();
			emit(which, (((cur + d) % DAY) + DAY) % DAY);
		}
	}

	const ticks = $derived(Array.from({ length: 24 }, (_, h) => h));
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

		<!-- Full ring track + the shaded span arc. -->
		<path
			d={arc(R, 0, DAY - 0.01)}
			class="stroke-muted/60"
			fill="none"
			stroke-width="12"
			stroke-linecap="round"
		/>
		<path
			d={arc(R, startMin, endMin)}
			class="stroke-primary"
			fill="none"
			stroke-width="12"
			stroke-linecap="round"
		/>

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
			aria-valuetext={fmtClock(start)}
			class="fill-card stroke-primary cursor-grab outline-none focus-visible:ring-4 focus-visible:ring-[var(--ring)]/40"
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
			aria-valuetext={fmtClock(end)}
			class="fill-card stroke-primary cursor-grab outline-none focus-visible:ring-4 focus-visible:ring-[var(--ring)]/40"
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
			{fmtClock(start)}
			<span class="px-1 text-border">·</span>
			<span class="font-medium text-foreground">{endLabel}</span>
			{fmtClock(end)}
		</p>
	{/if}
</div>
