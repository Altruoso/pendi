<script lang="ts" module>
	const pad = (n: number) => String(n).padStart(2, '0');

	/** "HH:mm" → minutes since midnight, or null when unparsable. */
	export function timeToMinutes(v: string | undefined): number | null {
		const m = /^(\d{1,2}):(\d{2})$/.exec((v ?? '').trim());
		if (!m) return null;
		const h = Number(m[1]);
		const min = Number(m[2]);
		if (h > 23 || min > 59) return null;
		return h * 60 + min;
	}

	/** Minutes since midnight (wraps past 24h) → canonical "HH:mm". */
	export function minutesToTime(total: number): string {
		const t = ((Math.round(total) % 1440) + 1440) % 1440;
		return `${pad(Math.floor(t / 60))}:${pad(t % 60)}`;
	}

	/** 90 → "1h 30m", 45 → "45m", 120 → "2h". */
	export function formatDuration(min: number): string {
		const h = Math.floor(min / 60);
		const m = min % 60;
		if (h === 0) return `${m}m`;
		return m ? `${h}h ${m}m` : `${h}h`;
	}
</script>

<script lang="ts">
	import TimeField from './time-field.svelte';
	import { cn } from '$lib/utils.js';

	/**
	 * Two coupled time fields with the length read back live between them, so
	 * "09:00 to 17:00" confirms itself as "8h" instead of leaving the math to the
	 * user (and a fat-fingered end time announces itself). End before start reads
	 * as an overnight block (night shifts are real), never a negative or blank
	 * duration. `minMinutes`/`maxMinutes` flag a suspicious length with a gentle
	 * hint — they never block anything. Values stay canonical "HH:mm" 24h;
	 * `hour12` only changes the display, same as TimeField.
	 */
	let {
		start = $bindable(),
		end = $bindable(),
		onStartChange,
		onEndChange,
		minuteStep = 5,
		hour12 = false,
		showDuration = true,
		overnight = true,
		minMinutes,
		maxMinutes,
		disabled = false,
		id,
		class: className
	}: {
		start?: string;
		end?: string;
		onStartChange?: (v: string) => void;
		onEndChange?: (v: string) => void;
		minuteStep?: number;
		hour12?: boolean;
		showDuration?: boolean;
		/** Interpret end < start as wrapping past midnight (default). */
		overnight?: boolean;
		/** Flag (never block) a block shorter than this many minutes. */
		minMinutes?: number;
		/** Flag (never block) a block longer than this many minutes. */
		maxMinutes?: number;
		disabled?: boolean;
		/** Applied to the start field (for an associated label). */
		id?: string;
		class?: string;
	} = $props();

	const s = $derived(timeToMinutes(start));
	const e = $derived(timeToMinutes(end));
	const isOvernight = $derived(s != null && e != null && e < s && overnight);
	const duration = $derived.by(() => {
		if (s == null || e == null) return null;
		const d = e - s;
		if (d > 0) return d;
		if (d < 0 && overnight) return d + 1440;
		return d === 0 ? 0 : null;
	});
	const hint = $derived.by(() => {
		if (s != null && e != null && e < s && !overnight) {
			return 'The end comes before the start.';
		}
		if (duration == null) return null;
		if (duration === 0) return 'Start and end are the same time right now.';
		if (minMinutes != null && duration < minMinutes) {
			return `Just ${formatDuration(duration)}. Worth a second look.`;
		}
		if (maxMinutes != null && duration > maxMinutes) {
			return `That's ${formatDuration(duration)}. Worth a second look.`;
		}
		return null;
	});
</script>

<div class={cn('space-y-1', className)}>
	<div class="flex items-center gap-2">
		<TimeField
			{id}
			bind:value={start}
			onValueChange={onStartChange}
			{minuteStep}
			{hour12}
			{disabled}
			aria-label="Start time"
			placeholder="Start"
			class="min-w-0 flex-1"
		/>
		{#if showDuration}
			<span
				class="bg-muted text-muted-foreground shrink-0 rounded-full px-2 py-0.5 text-xs whitespace-nowrap tabular-nums"
				aria-live="polite"
			>
				{#if duration != null && duration > 0}
					{isOvernight ? `${formatDuration(duration)} · overnight` : formatDuration(duration)}
				{:else}
					–
				{/if}
			</span>
		{/if}
		<TimeField
			bind:value={end}
			onValueChange={onEndChange}
			{minuteStep}
			{hour12}
			{disabled}
			aria-label="End time"
			placeholder="End"
			class="min-w-0 flex-1"
		/>
	</div>
	{#if hint}
		<p class="text-muted-foreground text-xs">{hint}</p>
	{/if}
</div>
