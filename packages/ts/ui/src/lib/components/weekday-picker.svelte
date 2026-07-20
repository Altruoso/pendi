<script lang="ts" module>
	/** Monday-first canonical week; `weekStart` only reorders the display. */
	const DAYS: { v: string; l: string; full: string }[] = [
		{ v: 'MO', l: 'Mon', full: 'Monday' },
		{ v: 'TU', l: 'Tue', full: 'Tuesday' },
		{ v: 'WE', l: 'Wed', full: 'Wednesday' },
		{ v: 'TH', l: 'Thu', full: 'Thursday' },
		{ v: 'FR', l: 'Fri', full: 'Friday' },
		{ v: 'SA', l: 'Sat', full: 'Saturday' },
		{ v: 'SU', l: 'Sun', full: 'Sunday' }
	];
	const WEEKDAY_SET = ['MO', 'TU', 'WE', 'TH', 'FR'];
	const WEEKEND_SET = ['SA', 'SU'];
</script>

<script lang="ts">
	import { ToggleGroup, ToggleGroupItem } from '$lib/components/ui/toggle-group/index.js';
	import { cn } from '$lib/utils.js';

	/**
	 * The one weekday selector: seven equal pills over the toggle-group primitive
	 * (which owns selected state, focus ring, aria-pressed, and arrow-key roving),
	 * so every "which days?" question in the app reads the same. Day codes are
	 * plain 'MO'..'SU' strings — no domain types — and the bound value always
	 * comes back sorted in week order. `quickSets` adds the one-tap
	 * Weekdays / Weekends / Every day row.
	 */
	let {
		value = $bindable([]),
		onValueChange,
		multiple = true,
		weekStart = 1,
		size = 'default',
		quickSets = false,
		disabled = [],
		class: className,
		'aria-label': ariaLabel
	}: {
		value?: string[];
		onValueChange?: (v: string[]) => void;
		multiple?: boolean;
		/** 0 = Sunday-first display, 1 = Monday-first (default). */
		weekStart?: 0 | 1;
		size?: 'sm' | 'default';
		quickSets?: boolean;
		/** Day codes that can't be toggled. */
		disabled?: string[];
		class?: string;
		'aria-label'?: string;
	} = $props();

	const ordered = $derived(weekStart === 0 ? [DAYS[6], ...DAYS.slice(0, 6)] : DAYS);
	const order = (d: string) => DAYS.findIndex((x) => x.v === d);

	function commit(next: string[]) {
		const sorted = [...next].sort((a, b) => order(a) - order(b));
		value = sorted;
		onValueChange?.(sorted);
	}

	function onGroupChange(next: string[]) {
		// Single mode keeps the string[] shape (0 or 1 items) so callers never
		// branch on the API; the newest toggle wins.
		if (!multiple && next.length > 1) {
			const added = next.find((d) => !value.includes(d));
			commit(added ? [added] : next.slice(-1));
			return;
		}
		commit(next);
	}

	const quickSetRows = $derived([
		{ label: 'Weekdays', days: WEEKDAY_SET },
		{ label: 'Weekends', days: WEEKEND_SET },
		{ label: 'Every day', days: DAYS.map((d) => d.v) }
	]);
	const isSet = (days: string[]) =>
		value.length === days.length && days.every((d) => value.includes(d));
</script>

<div class={cn('space-y-1.5', className)}>
	{#if quickSets && multiple}
		<div class="flex justify-end gap-1">
			{#each quickSetRows as q (q.label)}
				<button
					type="button"
					class={cn(
						'rounded-full px-2 py-0.5 text-xs transition-colors',
						isSet(q.days)
							? 'bg-primary/10 text-primary font-medium'
							: 'text-muted-foreground hover:bg-muted hover:text-foreground'
					)}
					onclick={() => commit(q.days.filter((d) => !disabled.includes(d)))}
				>
					{q.label}
				</button>
			{/each}
		</div>
	{/if}
	<ToggleGroup
		type="multiple"
		value={[...value]}
		onValueChange={(v) => onGroupChange(v as string[])}
		aria-label={ariaLabel ?? 'Days of the week'}
		class="grid w-full grid-cols-7 gap-1"
	>
		{#each ordered as d (d.v)}
			<ToggleGroupItem
				value={d.v}
				{size}
				disabled={disabled.includes(d.v)}
				aria-label={d.full}
				title={d.full}
				class={cn(
					'border-input data-[state=on]:border-primary data-[state=on]:bg-primary data-[state=on]:text-primary-foreground rounded-lg border px-0 text-xs',
					size === 'default' && 'h-11'
				)}
			>
				{d.l}
			</ToggleGroupItem>
		{/each}
	</ToggleGroup>
</div>
