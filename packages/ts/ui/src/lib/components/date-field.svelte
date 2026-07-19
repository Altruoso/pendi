<script lang="ts" module>
	import { parseDate, type CalendarDate } from '@internationalized/date';

	/** Parse an ISO "YYYY-MM-DD" string into a CalendarDate, or null. */
	function parseISO(v: string | undefined): CalendarDate | null {
		if (!v) return null;
		try {
			return parseDate(v.trim());
		} catch {
			return null;
		}
	}
</script>

<script lang="ts">
	import { DateFormatter, getLocalTimeZone, today, type DateValue } from '@internationalized/date';
	import { CalendarDays } from '@lucide/svelte';
	import * as Popover from '$lib/components/ui/popover/index.js';
	import { Calendar } from '$lib/components/ui/calendar/index.js';
	import { cn } from '$lib/utils.js';

	/**
	 * A themed calendar date picker that replaces bare `<input type="date">`. The
	 * canonical bound value is always an ISO "YYYY-MM-DD" string (so superforms/
	 * zod stay untouched); display formatting follows the browser locale. The
	 * popover pairs a month/year-dropdown Calendar (@internationalized/date under
	 * the hood — never raw Date math) with a typed field, and renders identically
	 * across iOS WebView, Android WebView, and desktop — no OS date chrome.
	 * `quickSets` adds relative one-tap chips ("Yesterday", "In a month") that fit
	 * a "when was/when by" question better than spinning a calendar; `clearable`
	 * lets an optional field go back to unset.
	 */
	let {
		value = $bindable(),
		onValueChange,
		min,
		max,
		quickSets,
		clearable = false,
		disabled = false,
		id,
		name,
		placeholder = 'Pick a date',
		'aria-label': ariaLabel,
		class: className,
		...restProps
	}: {
		/** ISO date "YYYY-MM-DD" (canonical; empty/undefined = unset). */
		value?: string;
		onValueChange?: (v: string | undefined) => void;
		/** Earliest selectable ISO date (inclusive). */
		min?: string;
		/** Latest selectable ISO date (inclusive). */
		max?: string;
		/** Relative one-tap chips shown in the popover (offset from today). */
		quickSets?: { label: string; offsetDays: number }[];
		/** Offer a Clear chip so the value can return to unset. */
		clearable?: boolean;
		disabled?: boolean;
		id?: string;
		name?: string;
		placeholder?: string;
		'aria-label'?: string;
		class?: string;
		[key: string]: unknown;
	} = $props();

	let open = $state(false);

	const parsed = $derived(parseISO(value));
	const minDate = $derived(parseISO(min));
	const maxDate = $derived(parseISO(max));

	const fmt = new DateFormatter(typeof navigator !== 'undefined' ? navigator.language : 'en', {
		dateStyle: 'medium'
	});
	const display = $derived(parsed ? fmt.format(parsed.toDate(getLocalTimeZone())) : '');

	// Where the calendar opens when nothing is picked yet: today clamped into the
	// allowed range, so a bounded field (e.g. a date of birth capped years back)
	// opens at its cap instead of a decade of month taps away.
	function initialMonth(): DateValue {
		const set = parseISO(value);
		if (set) return set;
		const now = today(getLocalTimeZone());
		const lo = parseISO(min);
		const hi = parseISO(max);
		if (hi && now.compare(hi) > 0) return hi;
		if (lo && now.compare(lo) < 0) return lo;
		return now;
	}
	let month = $state<DateValue>(initialMonth());

	// Re-center on the picked date each time the popover opens.
	$effect(() => {
		if (open && parsed) month = parsed;
	});

	const inRange = (d: CalendarDate): boolean =>
		!(minDate && d.compare(minDate) < 0) && !(maxDate && d.compare(maxDate) > 0);

	function commit(next: DateValue | undefined) {
		if (!next) return;
		const v = next.toString().slice(0, 10);
		value = v;
		onValueChange?.(v);
	}
	function onType(e: Event) {
		const typed = parseISO((e.currentTarget as HTMLInputElement).value);
		// Out-of-range typed dates are rejected, never silently clamped — the
		// calendar's disabled days say why.
		if (!typed || !inRange(typed)) return;
		commit(typed);
		month = typed;
	}
	function onTypedKeydown(e: KeyboardEvent) {
		if (e.key !== 'Enter') return;
		e.preventDefault();
		onType(e);
		open = false;
	}
	function quickSet(offsetDays: number) {
		const d = today(getLocalTimeZone()).add({ days: offsetDays });
		if (!inRange(d)) return;
		commit(d);
		month = d;
		open = false;
	}
	function clear() {
		value = undefined;
		onValueChange?.(undefined);
		open = false;
	}
</script>

<Popover.Root bind:open>
	<Popover.Trigger
		{id}
		{disabled}
		aria-label={ariaLabel}
		class={cn(
			'border-input bg-background hover:bg-muted/40 focus-visible:border-ring focus-visible:ring-ring/50 inline-flex h-9 w-full items-center justify-between gap-2 rounded-lg border px-3 text-sm transition-colors outline-none focus-visible:ring-[3px] disabled:pointer-events-none disabled:opacity-50',
			className
		)}
		{...restProps}
	>
		<span class={cn('truncate', !display && 'text-muted-foreground')}>
			{display || placeholder}
		</span>
		<CalendarDays class="text-muted-foreground size-4 shrink-0" />
	</Popover.Trigger>
	{#if name}
		<input type="hidden" {name} value={value ?? ''} />
	{/if}
	<Popover.Content class="w-auto p-2" align="start">
		{#if quickSets?.length || (clearable && parsed)}
			<div class="mb-2 flex flex-wrap gap-1.5">
				{#each quickSets ?? [] as q (q.label)}
					{@const d = today(getLocalTimeZone()).add({ days: q.offsetDays })}
					<button
						type="button"
						disabled={!inRange(d)}
						onclick={() => quickSet(q.offsetDays)}
						class="text-muted-foreground hover:bg-muted hover:text-foreground rounded-full border px-2.5 py-1 text-xs transition-colors disabled:pointer-events-none disabled:opacity-40"
					>
						{q.label}
					</button>
				{/each}
				{#if clearable && parsed}
					<button
						type="button"
						onclick={clear}
						class="text-muted-foreground hover:bg-muted hover:text-foreground ml-auto rounded-full border border-dashed px-2.5 py-1 text-xs transition-colors"
					>
						Clear
					</button>
				{/if}
			</div>
		{/if}
		<input
			type="text"
			inputmode="numeric"
			aria-label="Type a date as YYYY-MM-DD"
			placeholder="YYYY-MM-DD"
			value={parsed ? parsed.toString() : ''}
			onchange={onType}
			onkeydown={onTypedKeydown}
			class="border-input focus-visible:border-ring focus-visible:ring-ring/50 mb-2 h-8 w-full rounded-md border bg-transparent px-2.5 text-center text-sm tabular-nums outline-none focus-visible:ring-[3px]"
		/>
		<Calendar
			type="single"
			bind:placeholder={month}
			value={parsed ?? undefined}
			minValue={minDate ?? undefined}
			maxValue={maxDate ?? undefined}
			captionLayout="dropdown"
			onValueChange={(v) => {
				commit(v as DateValue | undefined);
				open = false;
			}}
		/>
	</Popover.Content>
</Popover.Root>
