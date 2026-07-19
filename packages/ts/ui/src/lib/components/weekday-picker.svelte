<script lang="ts" module>
	/** Canonical two-letter day codes, Monday-first. Plain strings on purpose —
	 *  no app enum coupling; callers cast to their own Weekday type. */
	export const WEEKDAY_CODES = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const;
	export type WeekdayCode = (typeof WEEKDAY_CODES)[number];

	const SHORT: Record<WeekdayCode, string> = {
		MO: 'Mon',
		TU: 'Tue',
		WE: 'Wed',
		TH: 'Thu',
		FR: 'Fri',
		SA: 'Sat',
		SU: 'Sun'
	};
	const LONG: Record<WeekdayCode, string> = {
		MO: 'Monday',
		TU: 'Tuesday',
		WE: 'Wednesday',
		TH: 'Thursday',
		FR: 'Friday',
		SA: 'Saturday',
		SU: 'Sunday'
	};

	/** "MO" → "Mon" (unknown codes pass through). The one label source every
	 *  weekday surface shares, so Thursday is never a lone ambiguous "T". */
	export function weekdayShort(code: string): string {
		return SHORT[code as WeekdayCode] ?? code;
	}
	/** "MO" → "Monday". */
	export function weekdayLong(code: string): string {
		return LONG[code as WeekdayCode] ?? code;
	}

	const WORK_DAYS: string[] = ['MO', 'TU', 'WE', 'TH', 'FR'];
	const WEEKEND_DAYS: string[] = ['SA', 'SU'];
</script>

<script lang="ts">
	import { ToggleGroup, ToggleGroupItem } from '$lib/components/ui/toggle-group/index.js';
	import { cn } from '$lib/utils.js';

	/**
	 * One weekday selector for every "which days?" question, so the concept looks
	 * and behaves the same everywhere: a full-width row of seven pills (three-letter
	 * labels — never a lone "T" that could be Tuesday or Thursday), ≥44px targets,
	 * selection/aria/keyboard owned by the underlying toggle-group. `quickSets`
	 * adds a one-tap "Weekdays / Weekends / Every day" row. Value is a plain,
	 * week-ordered string[] of day codes; no domain logic inside.
	 */
	let {
		value = $bindable([]),
		onValueChange,
		multiple = true,
		weekStart = 1,
		size = 'default',
		quickSets = false,
		disabled = false,
		disabledDays = [],
		id,
		'aria-label': ariaLabel,
		class: className
	}: {
		value?: string[];
		onValueChange?: (v: string[]) => void;
		/** Single-select mode still speaks string[] (0 or 1 entries). */
		multiple?: boolean;
		/** 1 = Monday-first (default, the app's calendar convention), 0 = Sunday-first. */
		weekStart?: 0 | 1;
		size?: 'sm' | 'default';
		/** Show the one-tap "Weekdays / Weekends / Every day" row. */
		quickSets?: boolean;
		disabled?: boolean;
		/** Individual day codes that can't be picked. */
		disabledDays?: string[];
		id?: string;
		'aria-label'?: string;
		class?: string;
	} = $props();

	const order: string[] = $derived(
		weekStart === 0 ? [WEEKDAY_CODES[6], ...WEEKDAY_CODES.slice(0, 6)] : [...WEEKDAY_CODES]
	);

	function set(next: string[]) {
		const sorted = [...next].sort((a, b) => order.indexOf(a) - order.indexOf(b));
		value = sorted;
		onValueChange?.(sorted);
	}

	const QUICK_SETS = [
		{ label: 'Weekdays', days: WORK_DAYS },
		{ label: 'Weekends', days: WEEKEND_DAYS },
		{ label: 'Every day', days: [...WEEKDAY_CODES] as string[] }
	];
</script>

{#snippet dayItems()}
	{#each order as code (code)}
		<ToggleGroupItem
			value={code}
			disabled={disabledDays.includes(code)}
			aria-label={weekdayLong(code)}
			title={weekdayLong(code)}
			class={cn(
				'text-muted-foreground bg-muted/40 data-[state=on]:border-primary data-[state=on]:bg-primary data-[state=on]:text-primary-foreground rounded-lg border border-transparent px-0 text-xs font-medium',
				size === 'sm' ? 'h-9' : 'h-11'
			)}
		>
			{weekdayShort(code)}
		</ToggleGroupItem>
	{/each}
{/snippet}

<div class={cn('space-y-1.5', className)}>
	{#if quickSets && multiple && !disabled}
		<div class="flex flex-wrap justify-end gap-1">
			{#each QUICK_SETS as q (q.label)}
				<button
					type="button"
					class="text-muted-foreground hover:bg-muted hover:text-foreground rounded-full border px-2.5 py-1 text-xs transition-colors"
					onclick={() => set(q.days.filter((d) => !disabledDays.includes(d)))}
				>
					{q.label}
				</button>
			{/each}
		</div>
	{/if}
	{#if multiple}
		<ToggleGroup
			type="multiple"
			{id}
			{value}
			onValueChange={(v) => set((v as string[]) ?? [])}
			{disabled}
			aria-label={ariaLabel}
			class="grid w-full grid-cols-7 gap-1"
		>
			{@render dayItems()}
		</ToggleGroup>
	{:else}
		<ToggleGroup
			type="single"
			{id}
			value={value[0] ?? ''}
			onValueChange={(v) => set(v ? [v as string] : [])}
			{disabled}
			aria-label={ariaLabel}
			class="grid w-full grid-cols-7 gap-1"
		>
			{@render dayItems()}
		</ToggleGroup>
	{/if}
</div>
