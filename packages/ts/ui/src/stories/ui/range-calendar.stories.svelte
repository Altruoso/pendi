<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';

	const { Story } = defineMeta({
		title: 'Primitives/RangeCalendar',
		tags: ['autodocs'],
		parameters: {
			docs: {
				description: {
					component:
						'The shadcn RangeCalendar wrapper over bits-ui for start/end selection, driven entirely by @internationalized/date values (never raw Date math). Use it for trip windows, breaks, and any span of days.'
				}
			}
		},
		argTypes: {
			value: {
				control: false,
				description: 'Bindable DateRange ({ start, end } of DateValues). Bound live in the stories.'
			},
			placeholder: {
				control: false,
				description:
					'Bindable month the view is showing (a DateValue). Bound in "Within season" to read the visible month back.'
			},
			ref: { control: false, description: 'Bindable root element reference.' },
			class: { control: 'text' },
			weekdayFormat: { control: 'inline-radio', options: ['narrow', 'short', 'long'] },
			buttonVariant: {
				control: 'select',
				options: ['default', 'outline', 'secondary', 'ghost', 'destructive', 'link'],
				description: 'Button variant for the prev/next month controls (ghost by default).'
			},
			captionLayout: {
				control: 'inline-radio',
				options: ['label', 'dropdown', 'dropdown-months', 'dropdown-years']
			},
			locale: { control: 'text' },
			months: {
				control: false,
				description:
					'Month list (numbers 1-12) for the dropdown caption select; defaults to locale month names. The Calendar story "Pick a birth year" demonstrates constraining these lists; the same props work here.'
			},
			years: {
				control: false,
				description:
					'Year list for the dropdown caption select; defaults to a sensible range. The Calendar story "Pick a birth year" demonstrates a constrained list; the same prop works here.'
			},
			monthFormat: {
				control: 'select',
				options: ['narrow', 'short', 'long', 'numeric', '2-digit'],
				description:
					'Month label format (also accepts a formatting function). Defaults to short for dropdown captions, long otherwise.'
			},
			yearFormat: {
				control: 'inline-radio',
				options: ['numeric', '2-digit'],
				description: 'Year label format (also accepts a formatting function).'
			},
			day: {
				control: false,
				description:
					'Snippet to render a custom day cell; receives { day, outsideMonth }. Demonstrated in "Custom day cells".'
			},
			disableDaysOutsideMonth: { control: 'boolean' }
		},
		args: {
			weekdayFormat: 'short',
			buttonVariant: 'ghost',
			captionLayout: 'label',
			locale: 'en-US',
			disableDaysOutsideMonth: false
		}
	});
</script>

<script lang="ts">
	import {
		RangeCalendar,
		Day as RangeCalendarDay
	} from '$lib/components/ui/range-calendar/index.js';
	import {
		DateFormatter,
		getLocalTimeZone,
		isWeekend,
		today,
		type DateValue
	} from '@internationalized/date';
	import type { DateRange } from 'bits-ui';

	const tz = getLocalTimeZone();
	const todayDate = today(tz);
	const mediumDate = new DateFormatter('en-US', { dateStyle: 'medium' });
	const monthLabel = new DateFormatter('en-US', { month: 'long', year: 'numeric' });

	let trip = $state<DateRange | undefined>({
		start: todayDate.add({ days: 14 }),
		end: todayDate.add({ days: 18 })
	});
	let breather = $state<DateRange | undefined>();
	let seasonMonth = $state<DateValue>(todayDate);

	/* Days a friend is also free, for the custom day-cell story. */
	const friendFreeDays = new Set(
		[todayDate.add({ days: 3 }), todayDate.add({ days: 4 }), todayDate.add({ days: 10 })].map((d) =>
			d.toString()
		)
	);

	function describeRange(range: DateRange | undefined): string {
		if (!range?.start || !range?.end) return 'Drag across the days you want away.';
		return `Away ${mediumDate.format(range.start.toDate(tz))} – ${mediumDate.format(range.end.toDate(tz))}.`;
	}
</script>

<Story
	name="Trip window"
	parameters={{
		docs: {
			description: {
				story: 'A DateRange bound to local runes state, with the chosen window read back below.'
			}
		}
	}}
>
	{#snippet template(args)}
		<div class="flex flex-col items-start gap-3">
			<div class="border-border rounded-xl border">
				<RangeCalendar {...args} bind:value={trip} />
			</div>
			<p class="text-muted-foreground text-sm">{describeRange(trip)}</p>
		</div>
	{/snippet}
</Story>

<Story
	name="Caption layouts"
	parameters={{
		docs: {
			description: {
				story:
					'The three dropdown caption layouts side by side; the default "label" layout appears in every other story.'
			}
		}
	}}
>
	{#snippet template(args)}
		<div class="flex flex-wrap items-start gap-6">
			<div class="flex flex-col gap-2">
				<span class="text-muted-foreground text-xs">dropdown</span>
				<div class="border-border rounded-xl border">
					<RangeCalendar {...args} captionLayout="dropdown" />
				</div>
			</div>
			<div class="flex flex-col gap-2">
				<span class="text-muted-foreground text-xs">dropdown-months</span>
				<div class="border-border rounded-xl border">
					<RangeCalendar {...args} captionLayout="dropdown-months" />
				</div>
			</div>
			<div class="flex flex-col gap-2">
				<span class="text-muted-foreground text-xs">dropdown-years</span>
				<div class="border-border rounded-xl border">
					<RangeCalendar {...args} captionLayout="dropdown-years" />
				</div>
			</div>
		</div>
	{/snippet}
</Story>

<Story
	name="Within season"
	parameters={{
		docs: {
			description: {
				story:
					'minValue/maxValue keep the breather inside the next three months, isDateUnavailable crosses out weekends (already yours), and the bindable placeholder reads the visible month back into the caption below.'
			}
		}
	}}
>
	{#snippet template(args)}
		<div class="flex flex-col items-start gap-3">
			<div class="border-border rounded-xl border">
				<RangeCalendar
					{...args}
					bind:value={breather}
					bind:placeholder={seasonMonth}
					minValue={todayDate}
					maxValue={todayDate.add({ months: 3 })}
					isDateUnavailable={(d) => isWeekend(d, 'en-US')}
				/>
			</div>
			<p class="text-muted-foreground text-sm">
				{breather?.start && breather?.end
					? describeRange(breather)
					: 'Pick a few weekdays off sometime in the next three months.'}
			</p>
			<p class="text-muted-foreground text-xs">
				Viewing {monthLabel.format(seasonMonth.toDate(tz))}.
			</p>
		</div>
	{/snippet}
</Story>

<Story
	name="Two months, outline nav"
	args={{ buttonVariant: 'outline', weekdayFormat: 'narrow', disableDaysOutsideMonth: true }}
	parameters={{
		docs: {
			description: {
				story: 'numberOfMonths, an alternate nav button variant, and narrow weekday labels.'
			}
		}
	}}
>
	{#snippet template(args)}
		<div class="border-border inline-block rounded-xl border">
			<RangeCalendar {...args} numberOfMonths={2} />
		</div>
	{/snippet}
</Story>

<Story
	name="Custom day cells"
	parameters={{
		docs: {
			description: {
				story: 'The day snippet replaces the default cell; a dot marks days a friend is also free.'
			}
		}
	}}
>
	{#snippet template(args)}
		<div class="flex flex-col items-start gap-3">
			<div class="border-border rounded-xl border">
				<RangeCalendar {...args}>
					{#snippet day({ day, outsideMonth })}
						<RangeCalendarDay>
							{day.day}
							{#if friendFreeDays.has(day.toString()) && !outsideMonth}
								<span class="bg-primary size-1 rounded-full"></span>
							{/if}
						</RangeCalendarDay>
					{/snippet}
				</RangeCalendar>
			</div>
			<p class="text-muted-foreground text-sm">A dot marks a day your friend is free too.</p>
		</div>
	{/snippet}
</Story>
