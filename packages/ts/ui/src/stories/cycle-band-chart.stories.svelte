<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import { getLocalTimeZone, today } from '@internationalized/date';
	import CycleBandChart from '$lib/components/cycle-band-chart.svelte';

	// Local-day ISO dates ending today, so the "Today" rail label lights up.
	const base = today(getLocalTimeZone());
	const iso = (daysAgo: number): string => base.subtract({ days: daysAgo }).toString();
	const series = (values: number[]): { date: string; value: number }[] =>
		values.map((value, i) => ({ date: iso(values.length - 1 - i), value }));

	// Sleep minutes against the 7-9h comfort band: one short night and one
	// long lie-in render hollow, the rest sit solid inside the band.
	const SLEEP = series([455, 470, 405, 490, 380, 505, 465, 550, 500, 475]);
	const SLEEP_BAND = { min: 420, max: 540, target: 480 };

	// You-time against the 2-5h band with aboveOk: generous days stay solid.
	const YOU_TIME = series([95, 150, 210, 340, 180, 240, 385, 160, 205, 265]);
	const YOU_BAND = { min: 120, max: 300 };

	// Obligations against a 9h ceiling, with a free weekend resting at zero.
	const OBLIGATIONS = series([510, 470, 585, 430, 605, 520, 0, 0, 495, 450]);
	const CEILING = { min: 0, max: 540 };

	// A movement week: bars carry what the device recorded, dots carry the
	// plan's committed minutes on the same scale.
	const MOVEMENT = series([35, 0, 52, 28, 64, 41, 30]);
	const MOVEMENT_PLAN = series([30, 30, 45, 30, 60, 45, 30]);
	const MOVEMENT_BAND = { min: 20, max: 75, target: 40 };

	const { Story } = defineMeta({
		title: 'Components/CycleBandChart',
		component: CycleBandChart,
		tags: ['autodocs'],
		argTypes: {
			data: {
				control: 'object',
				description: 'One value (minutes) per cycle, oldest first, up to about 14'
			},
			band: {
				control: 'object',
				description: 'Comfort band in minutes; omit max for an open-topped floor'
			},
			unit: { control: 'inline-radio', options: ['h', 'min'] },
			color: {
				control: 'text',
				description:
					'Any CSS color, but the bars are marks — pass a var(--kind-*-mark), not the raw hue'
			},
			today: { control: 'text', description: 'ISO date that earns the "Today" rail label' },
			marked: {
				control: 'text',
				description: 'ISO date whose bar carries the dot and full emphasis; defaults to today'
			},
			mode: {
				control: 'inline-radio',
				options: ['band', 'ceiling'],
				description: 'band = shaded comfort zone; ceiling = just a dashed max line'
			},
			aboveOk: { control: 'boolean' },
			dots: {
				control: 'object',
				description: 'A second, dot-rendered series on the same scale (e.g. planned minutes)'
			},
			dotLabel: { control: 'text' },
			onSelect: {
				control: false,
				description: 'Tapping a column hands back its date; omit and columns stay inert'
			},
			ariaLabel: { control: 'text' },
			class: { control: 'text' }
		},
		args: {
			data: SLEEP,
			band: SLEEP_BAND,
			color: 'var(--kind-rest-mark)',
			today: iso(0),
			ariaLabel: 'Sleep per night against your comfort band'
		}
	});
</script>

<script lang="ts">
	let openedCycle = $state<string | null>(null);
</script>

<Story name="Default" />

<!-- Above the band still renders solid: more you-time is an invitation, not a problem. -->
<Story
	name="You-time, above is welcome"
	args={{
		data: YOU_TIME,
		band: YOU_BAND,
		aboveOk: true,
		color: 'var(--kind-personal-mark)',
		ariaLabel: 'You-time per day against the 2-5h band'
	}}
/>

<!-- Ceiling mode: under the line is simply fine; the weekend rests at zero. -->
<Story
	name="Obligations ceiling"
	args={{
		data: OBLIGATIONS,
		band: CEILING,
		mode: 'ceiling',
		color: 'var(--kind-work-mark)',
		ariaLabel: 'Obligation minutes per day against a 9h ceiling'
	}}
/>

<Story
	name="Movement with planned dots"
	args={{
		data: MOVEMENT,
		band: MOVEMENT_BAND,
		unit: 'min',
		color: 'var(--kind-movement-mark)',
		dots: MOVEMENT_PLAN,
		dotLabel: 'planned',
		ariaLabel: 'Movement minutes recorded, with the planned minutes as dots'
	}}
/>

<Story name="Marked cycle" args={{ marked: iso(4) }} />

<Story name="Selectable columns">
	{#snippet template(args)}
		<div class="max-w-lg">
			<CycleBandChart {...args} onSelect={(d) => (openedCycle = d)} />
			<p class="mt-2 text-xs text-muted-foreground">
				{openedCycle ? `Opened ${openedCycle}.` : 'Tap or key into a column to open its day.'}
			</p>
		</div>
	{/snippet}
</Story>

<Story name="Single cycle" args={{ data: [{ date: iso(0), value: 465 }] }} />

<Story name="No data" args={{ data: [] }}>
	{#snippet template(args)}
		<div class="max-w-lg rounded-xl border border-dashed border-border bg-card p-3">
			<CycleBandChart {...args} />
			<p class="text-xs text-muted-foreground">Nothing recorded for this stretch yet.</p>
		</div>
	{/snippet}
</Story>
