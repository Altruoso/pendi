<script lang="ts" module>
	import { CalendarDate, getLocalTimeZone, parseDate, today } from '@internationalized/date';

	function tryParse(v: string | undefined): CalendarDate | undefined {
		if (!v) return undefined;
		try {
			return parseDate(v);
		} catch {
			return undefined;
		}
	}
</script>

<script lang="ts">
	import type { DateValue } from '@internationalized/date';
	import { CalendarIcon, X } from '@lucide/svelte';
	import { Calendar } from '$lib/components/ui/calendar/index.js';
	import * as Popover from '$lib/components/ui/popover/index.js';
	import { cn } from '$lib/utils.js';

	/**
	 * A themed date picker replacing bare `<input type="date">`: a trigger showing
	 * the formatted date opens the shadcn Calendar, identical on iOS, Android, and
	 * desktop. Optional `quickSets` chips ("Yesterday", "In a month") fill the
	 * field in one tap for questions a calendar spin fits poorly. The canonical
	 * value is always "YYYY-MM-DD" (or undefined — clearing is first-class), read
	 * and written through @internationalized/date.
	 */
	let {
		value = $bindable(undefined),
		onValueChange,
		min,
		max,
		placeholder = 'Pick a date',
		quickSets,
		clearable = true,
		disabled = false,
		id,
		name,
		'aria-label': ariaLabel,
		class: className
	}: {
		value?: string | undefined;
		onValueChange?: (v: string | undefined) => void;
		/** "YYYY-MM-DD" bounds, inclusive. */
		min?: string;
		max?: string;
		placeholder?: string;
		/** One-tap relative fills, offset in days from today (0 = today, -1 = yesterday). */
		quickSets?: { label: string; offsetDays: number }[];
		clearable?: boolean;
		disabled?: boolean;
		id?: string;
		name?: string;
		'aria-label'?: string;
		class?: string;
	} = $props();

	let open = $state(false);

	const parsed = $derived(tryParse(value));
	const display = $derived.by(() => {
		if (!parsed) return '';
		const date = parsed.toDate(getLocalTimeZone());
		const sameYear = parsed.year === today(getLocalTimeZone()).year;
		return new Intl.DateTimeFormat(undefined, {
			weekday: 'short',
			month: 'short',
			day: 'numeric',
			...(sameYear ? {} : { year: 'numeric' })
		}).format(date);
	});

	function commit(next: string | undefined) {
		value = next;
		onValueChange?.(next);
	}
	function onPick(d: DateValue | undefined) {
		commit(d ? d.toString() : undefined);
		if (d) open = false;
	}
	function quickSet(offsetDays: number) {
		commit(today(getLocalTimeZone()).add({ days: offsetDays }).toString());
		open = false;
	}
	function clear(e: Event) {
		e.stopPropagation();
		commit(undefined);
	}
</script>

<div class={cn('relative', className)}>
	<Popover.Root bind:open>
		<Popover.Trigger
			{id}
			{disabled}
			aria-label={ariaLabel}
			class="border-input bg-background hover:bg-muted/40 focus-visible:border-ring focus-visible:ring-ring/50 inline-flex h-9 w-full items-center justify-between gap-2 rounded-lg border px-3 text-sm transition-colors outline-none focus-visible:ring-[3px] disabled:pointer-events-none disabled:opacity-50"
		>
			<span class={cn('truncate', !display && 'text-muted-foreground')}>
				{display || placeholder}
			</span>
			<span class="flex shrink-0 items-center gap-1 {value && clearable ? 'pr-5' : ''}">
				<CalendarIcon class="text-muted-foreground size-4" />
			</span>
		</Popover.Trigger>
		{#if name}
			<input type="hidden" {name} value={value ?? ''} />
		{/if}
		<Popover.Content class="w-auto p-2" align="start">
			{#if quickSets?.length}
				<div class="mb-1 flex flex-wrap gap-1">
					{#each quickSets as q (q.label)}
						<button
							type="button"
							class="text-muted-foreground hover:bg-muted hover:text-foreground rounded-full border px-2.5 py-1 text-xs transition-colors"
							onclick={() => quickSet(q.offsetDays)}
						>
							{q.label}
						</button>
					{/each}
				</div>
			{/if}
			<Calendar
				type="single"
				value={parsed}
				onValueChange={onPick}
				minValue={tryParse(min)}
				maxValue={tryParse(max)}
				captionLayout="dropdown"
			/>
		</Popover.Content>
	</Popover.Root>
	{#if value && clearable && !disabled}
		<button
			type="button"
			aria-label="Clear date"
			class="text-muted-foreground hover:bg-muted hover:text-foreground absolute top-1/2 right-9 grid size-5 -translate-y-1/2 place-items-center rounded-full transition-colors"
			onclick={clear}
		>
			<X class="size-3.5" />
		</button>
	{/if}
</div>
