<script module lang="ts">
	export type EnergyLevel = 'low' | 'medium' | 'high';
	export type TimeKind = 'work' | 'rest' | 'movement' | 'break' | 'connection' | 'personal';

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
	import { KIND_CLASS, ENERGY_BORDER } from '$lib/internal/activity-style.js';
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

	const tz = getLocalTimeZone();
	const now = today(tz);

	const iso = (d: DateValue) =>
		`${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;

	const byDate = $derived.by(() => {
		const grouped: Record<string, DayPlanCalendarEntry[]> = {};
		for (const e of entries) (grouped[e.date] ??= []).push(e);
		return grouped;
	});

	// Monday-start grid of the displayed month, padded with blanks at BOTH ends.
	// The trailing pad is not cosmetic: the grid paints its own gutters by
	// showing `bg-border` through `gap-px`, so any slot left unfilled in the
	// last row is a bare slab of the border color — invisible on a theme whose
	// border is a hairline, a black rectangle on one whose border is ink.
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
		while (out.length % 7 !== 0) out.push(null);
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
				<!-- Opaque, not a tint: the grid's own gutters are painted with the
				     border color (`bg-border` + `gap-px` on the parent), so a
				     translucent cell composites over THAT, not over the page. On a
				     theme whose border is ink rather than a faint hairline, a 40%
				     tint reads as a black hole. Opaque muted is within ~0.03 L of
				     the old blend on every existing theme. -->
				<div class="bg-muted min-h-24"></div>
			{:else}
				{@const dayEntries = byDate[cell.key] ?? []}
				<button
					type="button"
					onclick={() => onSelectDay?.(cell.key)}
					class={cn(
						'bg-card hover:bg-accent/60 min-h-24 cursor-pointer p-1.5 text-left transition-colors',
						isToday(cell.date) && 'ring-primary-mark ring-2 ring-inset'
					)}
				>
					<!-- 12px, so this is small TEXT and owes 4.5:1 — a floor no member of
					     the accent family reaches, `--primary-mark` included: the mark is
					     built to 3:1, the graphical/large-text bar. It is still the right
					     token of the two and clears its own floor against this cell's
					     `bg-card` ground (3.26 on the shipped Dawn × Clementine default,
					     3.08 at worst across all 49 pairings), but the gap to 4.5 is real
					     and is not a token's to close.

					     Left in the accent deliberately, unlike the timeline's "done"
					     chip: there the colour was the ONLY thing separating two states,
					     so it had to become a filled chip. Here the 2px ring above
					     already says "today" and the numeral is a redundant cue, so the
					     remaining choice is cosmetic — drop the accent or keep a known
					     shortfall — and that is a design call, flagged rather than
					     quietly rounded. -->
					<span
						class={cn(
							'text-xs font-medium',
							isToday(cell.date) ? 'text-primary-mark' : 'text-muted-foreground'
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
