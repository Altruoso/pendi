<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import { getLocalTimeZone, today } from '@internationalized/date';
	import SleepStagesChart, { type NightDatum } from '$lib/components/sleep-stages-chart.svelte';

	// Local-day ISO dates ending today, so the "Today" rail label lights up.
	const base = today(getLocalTimeZone());
	const iso = (daysAgo: number): string => base.subtract({ days: daysAgo }).toString();

	// A week of nights from a watch: deep + core + REM sum to asleepMin, with
	// the in-night awake time riding on top as a hollow cap. One phone-only
	// night (no stages) sits mid-week, the honest single bar.
	const WEEK: NightDatum[] = [
		{ date: iso(6), asleepMin: 432, deepMin: 76, lightMin: 262, remMin: 94, awakeMin: 12 },
		{ date: iso(5), asleepMin: 465, deepMin: 88, lightMin: 272, remMin: 105, awakeMin: 8 },
		{ date: iso(4), asleepMin: 401, deepMin: 62, lightMin: 251, remMin: 88, awakeMin: 26 },
		{ date: iso(3), asleepMin: 489, deepMin: 95, lightMin: 283, remMin: 111, awakeMin: 6 },
		{ date: iso(2), asleepMin: 448 },
		{ date: iso(1), asleepMin: 512, deepMin: 92, lightMin: 300, remMin: 120, awakeMin: 10 },
		{ date: iso(0), asleepMin: 471, deepMin: 84, lightMin: 277, remMin: 110, awakeMin: 9 }
	];

	// A phone-only week: totals without shape, so every bar renders solid.
	const PHONE_WEEK: NightDatum[] = [
		{ date: iso(6), asleepMin: 418 },
		{ date: iso(5), asleepMin: 452 },
		{ date: iso(4), asleepMin: 396 },
		{ date: iso(3), asleepMin: 505 },
		{ date: iso(2), asleepMin: 447 },
		{ date: iso(1), asleepMin: 530 },
		{ date: iso(0), asleepMin: 462 }
	];

	const BAND = { min: 420, max: 540, target: 480 };

	const { Story } = defineMeta({
		title: 'Components/SleepStagesChart',
		component: SleepStagesChart,
		tags: ['autodocs'],
		argTypes: {
			data: {
				control: 'object',
				description: 'One night per local day, oldest first, up to about 14'
			},
			band: {
				control: 'object',
				description: 'Comfort band in minutes: min, optional max, optional target line'
			},
			today: { control: 'text', description: 'ISO date that earns the "Today" rail label' },
			marked: {
				control: 'text',
				description: 'ISO date whose bar carries the dot and full emphasis; defaults to today'
			},
			onSelect: {
				control: false,
				description: 'Tapping a column hands back its date; omit and columns stay inert'
			},
			ariaLabel: { control: 'text' },
			class: { control: 'text' }
		},
		args: {
			data: WEEK,
			band: BAND,
			today: iso(0),
			ariaLabel: 'Nights asleep this week, staged where the device recorded stages'
		}
	});
</script>

<script lang="ts">
	let openedNight = $state<string | null>(null);
</script>

<Story name="Default" />

<Story name="Phone-only nights" args={{ data: PHONE_WEEK }} />

<Story name="Marked night" args={{ marked: iso(3) }} />

<!-- Only a floor: the band stays open-topped, long nights simply stand tall. -->
<Story name="Floor-only band" args={{ band: { min: 420 } }} />

<Story name="Selectable nights">
	{#snippet template(args)}
		<div class="max-w-lg">
			<SleepStagesChart {...args} onSelect={(d) => (openedNight = d)} />
			<p class="mt-2 text-xs text-muted-foreground">
				{openedNight ? `Opened ${openedNight}.` : 'Tap or key into a night to open its detail.'}
			</p>
		</div>
	{/snippet}
</Story>

<Story name="Single night" args={{ data: [WEEK[WEEK.length - 1]] }} />

<Story name="No data" args={{ data: [] }}>
	{#snippet template(args)}
		<div class="max-w-lg rounded-xl border border-dashed border-border bg-card p-3">
			<SleepStagesChart {...args} />
			<p class="text-xs text-muted-foreground">No nights recorded yet.</p>
		</div>
	{/snippet}
</Story>
