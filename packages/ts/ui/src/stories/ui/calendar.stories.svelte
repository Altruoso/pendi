<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';

	const { Story } = defineMeta({
		title: 'Primitives/Calendar',
		tags: ['autodocs'],
		parameters: {
			docs: {
				description: {
					component:
						'The shadcn Calendar wrapper over bits-ui, driven entirely by @internationalized/date values (never raw Date math). Compose it inside popovers and higher fields such as date-field; colors follow the active Pendi theme and accent.'
				}
			}
		},
		argTypes: {
			type: {
				control: false,
				description:
					'Selection mode (bits-ui discriminant). Not a live control: each template hardcodes its type because the value shape (DateValue vs DateValue[]) follows it. Single and multiple each have a dedicated story.'
			},
			value: {
				control: false,
				description:
					'Bindable selection: a DateValue (single) or DateValue[] (multiple). Bound live in the stories.'
			},
			placeholder: {
				control: false,
				description:
					'Bindable month the view is showing (a DateValue). Bound in "Within bounds" to read the visible month back.'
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
					'Month list (numbers 1-12) for the dropdown caption select; defaults to locale month names. Constrain it the same way "Pick a birth year" constrains years.'
			},
			years: {
				control: false,
				description:
					'Year list for the dropdown caption select; defaults to a sensible range. A constrained list is demonstrated in "Pick a birth year" (the pattern also applies to RangeCalendar).'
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
	import { Calendar, Day as CalendarDay } from '$lib/components/ui/calendar/index.js';
	import {
		DateFormatter,
		getLocalTimeZone,
		isWeekend,
		today,
		type DateValue
	} from '@internationalized/date';

	const tz = getLocalTimeZone();
	const todayDate = today(tz);
	const fullDate = new DateFormatter('en-US', { dateStyle: 'full' });
	const monthLabel = new DateFormatter('en-US', { month: 'long', year: 'numeric' });

	let restDay = $state<DateValue | undefined>(todayDate.add({ days: 3 }));
	let quietEvenings = $state<DateValue[]>([todayDate.add({ days: 2 }), todayDate.add({ days: 9 })]);
	let checkIn = $state<DateValue | undefined>();
	let visibleMonth = $state<DateValue>(todayDate);
	let birthday = $state<DateValue | undefined>();

	/* Constrained year list for the dropdown-caption story: plausible birth years only. */
	const birthYears = Array.from({ length: 88 }, (_, i) => todayDate.year - 13 - i);
	const birthYearView = todayDate.subtract({ years: 30 });

	/* Days that already hold a plan, for the custom day-cell story. */
	const plannedDays = new Set(
		[todayDate.add({ days: 1 }), todayDate.add({ days: 4 }), todayDate.add({ days: 8 })].map((d) =>
			d.toString()
		)
	);
</script>

<Story
	name="Pick a rest day"
	parameters={{
		docs: {
			description: {
				story: 'Single selection bound to a DateValue, with the chosen day read back below.'
			}
		}
	}}
>
	{#snippet template(args)}
		<div class="flex flex-col items-start gap-3">
			<div class="border-border rounded-xl border">
				<Calendar
					{...args}
					type="single"
					value={restDay}
					onValueChange={(v) => (restDay = v as DateValue | undefined)}
				/>
			</div>
			<p class="text-muted-foreground text-sm">
				{restDay ? `Rest day: ${fullDate.format(restDay.toDate(tz))}` : 'Pick a day to rest.'}
			</p>
		</div>
	{/snippet}
</Story>

<Story
	name="Quiet evenings (multiple)"
	parameters={{
		docs: {
			description: { story: 'Multiple selection bound to a DateValue[] array.' }
		}
	}}
>
	{#snippet template(args)}
		<div class="flex flex-col items-start gap-3">
			<div class="border-border rounded-xl border">
				<Calendar
					{...args}
					type="multiple"
					value={quietEvenings}
					onValueChange={(v) => (quietEvenings = (v ?? []) as DateValue[])}
				/>
			</div>
			<p class="text-muted-foreground text-sm">
				{quietEvenings.length === 1
					? '1 quiet evening kept clear this month.'
					: `${quietEvenings.length} quiet evenings kept clear this month.`}
			</p>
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
					<Calendar {...args} type="single" captionLayout="dropdown" />
				</div>
			</div>
			<div class="flex flex-col gap-2">
				<span class="text-muted-foreground text-xs">dropdown-months</span>
				<div class="border-border rounded-xl border">
					<Calendar {...args} type="single" captionLayout="dropdown-months" />
				</div>
			</div>
			<div class="flex flex-col gap-2">
				<span class="text-muted-foreground text-xs">dropdown-years</span>
				<div class="border-border rounded-xl border">
					<Calendar {...args} type="single" captionLayout="dropdown-years" />
				</div>
			</div>
		</div>
	{/snippet}
</Story>

<Story
	name="Pick a birth year"
	parameters={{
		docs: {
			description: {
				story:
					'captionLayout "dropdown" with a constrained years list (a birth-year range), so the year select only offers plausible years. RangeCalendar accepts the same months/years props; this story is the reference for both wrappers.'
			}
		}
	}}
>
	{#snippet template(args)}
		<div class="flex flex-col items-start gap-3">
			<div class="border-border rounded-xl border">
				<Calendar
					{...args}
					type="single"
					value={birthday}
					onValueChange={(v) => (birthday = v as DateValue | undefined)}
					captionLayout="dropdown"
					years={birthYears}
					placeholder={birthYearView}
					maxValue={todayDate}
				/>
			</div>
			<p class="text-muted-foreground text-sm">
				{birthday
					? `Born ${fullDate.format(birthday.toDate(tz))}.`
					: 'Jump straight to your birth year from the dropdown.'}
			</p>
		</div>
	{/snippet}
</Story>

<Story
	name="Within bounds"
	parameters={{
		docs: {
			description: {
				story:
					'minValue/maxValue limit booking to the next six weeks, isDateUnavailable crosses out weekends, and the bindable placeholder reads the visible month back.'
			}
		}
	}}
>
	{#snippet template(args)}
		<div class="flex flex-col items-start gap-3">
			<div class="border-border rounded-xl border">
				<Calendar
					{...args}
					type="single"
					value={checkIn}
					onValueChange={(v) => (checkIn = v as DateValue | undefined)}
					bind:placeholder={visibleMonth}
					minValue={todayDate}
					maxValue={todayDate.add({ weeks: 6 })}
					isDateUnavailable={(d) => isWeekend(d, 'en-US')}
				/>
			</div>
			<p class="text-muted-foreground text-sm">
				Viewing {monthLabel.format(visibleMonth.toDate(tz))}. Weekdays in the next six weeks are
				open; weekends stay yours.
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
			<Calendar {...args} type="single" numberOfMonths={2} />
		</div>
	{/snippet}
</Story>

<Story
	name="Custom day cells"
	parameters={{
		docs: {
			description: {
				story: 'The day snippet replaces the default cell; days with something planned carry a dot.'
			}
		}
	}}
>
	{#snippet template(args)}
		<div class="flex flex-col items-start gap-3">
			<div class="border-border rounded-xl border">
				<Calendar {...args} type="single">
					{#snippet day({ day, outsideMonth })}
						<CalendarDay>
							{day.day}
							{#if plannedDays.has(day.toString()) && !outsideMonth}
								<span class="bg-primary size-1 rounded-full"></span>
							{/if}
						</CalendarDay>
					{/snippet}
				</Calendar>
			</div>
			<p class="text-muted-foreground text-sm">A dot marks a day that already holds a plan.</p>
		</div>
	{/snippet}
</Story>
