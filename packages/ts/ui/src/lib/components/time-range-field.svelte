<script lang="ts" module>
	function toMin(v: string | undefined): number | null {
		const m = /^(\d{1,2}):(\d{2})$/.exec((v ?? '').trim());
		if (!m) return null;
		const h = Number(m[1]);
		const min = Number(m[2]);
		if (h > 23 || min > 59) return null;
		return h * 60 + min;
	}
</script>

<script lang="ts">
	import { formatDuration } from '@pendi/types';
	import TimeField from './time-field.svelte';
	import { cn } from '$lib/utils.js';

	/**
	 * Two coupled time inputs with the length read back live between them, so a
	 * fat-fingered 22-hour block announces itself instead of sailing through.
	 * End before start reads as an overnight window (with a hint) when `overnight`
	 * is allowed, never a negative or blank duration. `minMinutes` / `maxMinutes`
	 * flag a suspiciously short or long block without ever blocking entry.
	 */
	let {
		start = $bindable(''),
		end = $bindable(''),
		onStartChange,
		onEndChange,
		step = 5,
		showDuration = true,
		overnight = true,
		minMinutes,
		maxMinutes,
		hints = true,
		hour12 = false,
		disabled = false,
		startId,
		endId,
		startLabel = 'Start time',
		endLabel = 'End time',
		class: className
	}: {
		start?: string;
		end?: string;
		onStartChange?: (v: string) => void;
		onEndChange?: (v: string) => void;
		/** Minute step for both pickers. */
		step?: number;
		showDuration?: boolean;
		/** Allow end < start to mean "ends the next day". */
		overnight?: boolean;
		/** Durations shorter than this get a gentle flag (never a block). */
		minMinutes?: number;
		/** Durations longer than this get a gentle flag (never a block). */
		maxMinutes?: number;
		/** Hide the caption row (overnight/short/long) where the surrounding form
		 *  already narrates the range — e.g. a sleep window, where "ends the next
		 *  day" is the normal case, not news. The duration chip stays. */
		hints?: boolean;
		hour12?: boolean;
		disabled?: boolean;
		startId?: string;
		endId?: string;
		/** Accessible names for the two pickers. */
		startLabel?: string;
		endLabel?: string;
		class?: string;
	} = $props();

	const range = $derived.by(() => {
		const s = toMin(start);
		const e = toMin(end);
		if (s == null || e == null) return null;
		const diff = e - s;
		if (diff < 0) return overnight ? { minutes: diff + 24 * 60, overnight: true } : null;
		return { minutes: diff, overnight: false };
	});
	const tooShort = $derived(
		minMinutes != null && range != null && !range.overnight && range.minutes < minMinutes
	);
	// The fat-finger case is a too-long block (09:00–07:00 meant as –17:00), which
	// usually reads as overnight, so the long flag applies there too.
	const tooLong = $derived(maxMinutes != null && range != null && range.minutes > maxMinutes);
</script>

<div class={cn('space-y-1', className)}>
	<div class="flex items-center gap-2">
		<TimeField
			id={startId}
			bind:value={start}
			onValueChange={onStartChange}
			minuteStep={step}
			{hour12}
			{disabled}
			aria-label={startLabel}
			class="min-w-0 flex-1"
		/>
		{#if showDuration}
			<span
				class={cn(
					'bg-muted text-muted-foreground shrink-0 rounded-full px-2 py-0.5 text-xs whitespace-nowrap tabular-nums',
					range == null && 'invisible'
				)}
			>
				{#if range}
					{formatDuration(range.minutes)}{range.overnight ? ' · overnight' : ''}
				{:else}
					&nbsp;
				{/if}
			</span>
		{/if}
		<TimeField
			id={endId}
			bind:value={end}
			onValueChange={onEndChange}
			minuteStep={step}
			{hour12}
			{disabled}
			aria-label={endLabel}
			class="min-w-0 flex-1"
		/>
	</div>
	{#if hints && tooLong && range}
		<p class="text-muted-foreground text-xs">
			That's {formatDuration(range.minutes)}{range.overnight ? ', ending the next day' : ''}. Worth
			a second look.
		</p>
	{:else if hints && range?.overnight}
		<p class="text-muted-foreground text-xs">Ends the next day.</p>
	{:else if hints && tooShort}
		<p class="text-muted-foreground text-xs">
			That's under {formatDuration(minMinutes ?? 0)}. Just checking it's what you meant.
		</p>
	{/if}
</div>
