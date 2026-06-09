<script module lang="ts">
	export type EnergyLevel = 'low' | 'medium' | 'high';
	export type TimeKind = 'work' | 'rest' | 'movement' | 'meal' | 'connection' | 'personal';

	export interface DayPlanCalendarEntry {
		/** ISO date, YYYY-MM-DD. */
		date: string;
		/** Optional time label, e.g. "09:30". */
		time?: string;
		title: string;
		kind: TimeKind;
		energy?: EnergyLevel;
	}
</script>

<script lang="ts">
	import { CalendarDate, getLocalTimeZone, today, type DateValue } from '@internationalized/date';
	import { ChevronLeft, ChevronRight } from '@lucide/svelte';
	import { Button } from '$lib/components/ui/button/index.js';
	import { cn } from '$lib/utils.js';

	let {
		entries = [],
		month = $bindable(today(getLocalTimeZone())),
		onSelectDay
	}: {
		entries?: DayPlanCalendarEntry[];
		/** Any date within the displayed month. */
		month?: DateValue;
		onSelectDay?: (date: string) => void;
	} = $props();

	const MONTHS = [
		'January',
		'February',
		'March',
		'April',
		'May',
		'June',
		'July',
		'August',
		'September',
		'October',
		'November',
		'December'
	];
	const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

	// Calm, theme-aware tints per kind of time. Holistic: rest/movement/meal read
	// as legitimately as work. Static strings so Tailwind keeps them.
	const KIND_CLASS: Record<TimeKind, string> = {
		work: 'bg-kind-work/15 text-kind-work',
		rest: 'bg-kind-rest/15 text-kind-rest',
		movement: 'bg-kind-movement/15 text-kind-movement',
		meal: 'bg-kind-meal/15 text-kind-meal',
		connection: 'bg-kind-connection/15 text-kind-connection',
		personal: 'bg-kind-personal/15 text-kind-personal'
	};
	const ENERGY_BORDER: Record<EnergyLevel, string> = {
		low: 'border-l-energy-low',
		medium: 'border-l-energy-medium',
		high: 'border-l-energy-high'
	};

	const tz = getLocalTimeZone();
	const now = today(tz);

	const iso = (d: DateValue) =>
		`${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;

	const byDate = $derived.by(() => {
		const grouped: Record<string, DayPlanCalendarEntry[]> = {};
		for (const e of entries) (grouped[e.date] ??= []).push(e);
		return grouped;
	});

	// Monday-start grid of the displayed month, padded with leading blanks.
	const cells = $derived.by(() => {
		const first = new CalendarDate(month.year, month.month, 1);
		const daysInMonth = first.calendar.getDaysInMonth(first);
		// getDayOfWeek with locale "en-US" returns 0=Sun..6=Sat; shift to Mon=0.
		let lead = (first.toDate(tz).getDay() + 6) % 7;
		const out: ({ date: CalendarDate; key: string } | null)[] = [];
		for (let i = 0; i < lead; i++) out.push(null);
		for (let d = 1; d <= daysInMonth; d++) {
			const date = new CalendarDate(month.year, month.month, d);
			out.push({ date, key: iso(date) });
		}
		return out;
	});

	const isToday = (d: CalendarDate) =>
		d.year === now.year && d.month === now.month && d.day === now.day;

	function prevMonth() {
		month = month.subtract({ months: 1 });
	}
	function nextMonth() {
		month = month.add({ months: 1 });
	}
	function goToday() {
		month = today(tz);
	}
</script>

<div class="space-y-3">
	<div class="flex items-center justify-between">
		<div class="flex items-center gap-2">
			<Button variant="outline" size="icon" class="size-8" onclick={prevMonth}>
				<ChevronLeft class="size-4" />
				<span class="sr-only">Previous month</span>
			</Button>
			<span class="min-w-36 text-center font-display text-lg font-medium">
				{MONTHS[month.month - 1]}
				{month.year}
			</span>
			<Button variant="outline" size="icon" class="size-8" onclick={nextMonth}>
				<ChevronRight class="size-4" />
				<span class="sr-only">Next month</span>
			</Button>
		</div>
		<Button variant="ghost" size="sm" onclick={goToday}>Today</Button>
	</div>

	<div class="bg-border grid grid-cols-7 gap-px overflow-hidden rounded-xl border">
		{#each WEEKDAYS as day (day)}
			<div class="bg-muted text-muted-foreground px-2 py-1.5 text-center text-xs font-medium">
				{day}
			</div>
		{/each}

		{#each cells as cell, i (cell?.key ?? `pad-${i}`)}
			{#if cell === null}
				<div class="bg-muted/40 min-h-24"></div>
			{:else}
				{@const dayEntries = byDate[cell.key] ?? []}
				<button
					type="button"
					onclick={() => onSelectDay?.(cell.key)}
					class={cn(
						'bg-card hover:bg-accent/60 min-h-24 cursor-pointer p-1.5 text-left transition-colors',
						isToday(cell.date) && 'ring-primary ring-2 ring-inset'
					)}
				>
					<span
						class={cn(
							'text-xs font-medium',
							isToday(cell.date) ? 'text-primary' : 'text-muted-foreground'
						)}
					>
						{cell.date.day}
					</span>
					<div class="mt-1 space-y-1">
						{#each dayEntries as entry (entry.date + (entry.time ?? '') + entry.title)}
							<div
								class={cn(
									'truncate rounded-md border-l-2 px-1.5 py-0.5 text-[11px] font-medium',
									KIND_CLASS[entry.kind],
									entry.energy ? ENERGY_BORDER[entry.energy] : 'border-l-transparent'
								)}
								title={`${entry.time ? entry.time + ' · ' : ''}${entry.title}`}
							>
								{#if entry.time}<span class="tabular-nums opacity-70">{entry.time}</span>
								{/if}{entry.title}
							</div>
						{/each}
					</div>
				</button>
			{/if}
		{/each}
	</div>

	<div class="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
		{#each Object.entries(KIND_CLASS) as [kind, klass] (kind)}
			<span class="flex items-center gap-1.5 capitalize">
				<span class={cn('inline-block size-2.5 rounded', klass)}></span>
				{kind}
			</span>
		{/each}
	</div>
</div>
