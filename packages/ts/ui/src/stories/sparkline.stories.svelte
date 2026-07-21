<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import Sparkline, { type SparklinePoint } from '$lib/components/sparkline.svelte';

	// Focused minutes per day over the last two weeks: a gentle upward drift
	// with a rest day in the middle, the shape a real fortnight tends to have.
	const focusMinutes = [95, 110, 80, 125, 140, 60, 0, 105, 130, 150, 90, 120, 160, 145];
	// The same fortnight as labeled points: the { value, label } arm of `data`.
	const labeledFocus: SparklinePoint[] = focusMinutes.map((value, i) => ({
		value,
		label: `Day ${i + 1}`
	}));
	// Cups of water each day this week, against a daily goal of 8.
	const waterCups = [5, 6, 4, 7, 8, 6, 7];
	// Hours slept each night: hovers around the 7-9 comfort band.
	const sleepHours = [7.2, 6.8, 7.5, 8.1, 6.4, 7.9, 8.4];

	const { Story } = defineMeta({
		title: 'Components/Sparkline',
		component: Sparkline,
		tags: ['autodocs'],
		argTypes: {
			data: {
				control: 'object',
				description: 'Numbers or { value, label } points, oldest first'
			},
			variant: { control: 'inline-radio', options: ['line', 'area', 'bars'] },
			height: { control: { type: 'range', min: 16, max: 120, step: 4 } },
			color: {
				control: 'text',
				description: 'Any CSS color; token vars like var(--kind-movement) keep it theme-aware'
			},
			goal: { control: 'number' },
			band: {
				control: 'object',
				description: 'Soft comfort band { min, max? }, shaded, never a fail line'
			},
			markLast: { control: 'boolean' },
			ariaLabel: { control: 'text' },
			class: { control: 'text' }
		},
		args: {
			data: focusMinutes,
			variant: 'line',
			height: 40,
			markLast: false,
			ariaLabel: 'Focused minutes each day over the last two weeks',
			class: 'max-w-xs'
		}
	});
</script>

<Story name="Default" />

<Story
	name="Area"
	args={{
		variant: 'area',
		markLast: true,
		ariaLabel: 'Focused minutes each day, filled to show the overall volume'
	}}
/>

<Story
	name="Bars"
	args={{
		variant: 'bars',
		data: waterCups,
		goal: 8,
		height: 48,
		markLast: true,
		color: 'var(--kind-break)',
		ariaLabel: 'Cups of water each day this week against a goal of eight'
	}}
/>

<Story
	name="With goal line"
	args={{
		data: labeledFocus,
		goal: 120,
		markLast: true,
		ariaLabel: 'Focused minutes each day against a 120 minute goal'
	}}
/>

<Story
	name="Comfort band"
	args={{
		variant: 'area',
		data: sleepHours,
		band: { min: 7, max: 9 },
		height: 56,
		color: 'var(--kind-rest)',
		markLast: true,
		ariaLabel: 'Hours slept each night against the 7 to 9 hour comfort band'
	}}
/>

<Story
	name="Open-ended band"
	args={{
		variant: 'area',
		data: sleepHours,
		band: { min: 7 },
		height: 56,
		color: 'var(--kind-rest)',
		markLast: true,
		ariaLabel: 'Hours slept each night against a floor of 7 hours with no ceiling'
	}}
/>

<Story
	name="Single reading"
	args={{
		data: [132],
		ariaLabel: 'One focused session logged so far: 132 minutes'
	}}
/>

<Story
	name="No data yet"
	args={{
		data: [],
		ariaLabel: 'No readings logged yet'
	}}
>
	{#snippet template(args)}
		<!-- With nothing to draw the component renders nothing; the frame proves it. -->
		<div class="border-border bg-card max-w-xs rounded-xl border p-4">
			<p class="text-muted-foreground mb-1 text-xs">Readings will appear once a day is logged.</p>
			<Sparkline {...args} />
		</div>
	{/snippet}
</Story>

<Story name="Kind colors">
	{#snippet template(args)}
		<!-- The same primitive across kinds of time: each row keeps its token color. -->
		<div class="max-w-xs space-y-4">
			<div>
				<p class="text-muted-foreground mb-1 text-xs font-medium">Movement</p>
				<Sparkline
					{...args}
					class={undefined}
					data={[20, 35, 0, 40, 25, 55, 45]}
					variant="bars"
					color="var(--kind-movement)"
					ariaLabel="Minutes of movement each day this week"
				/>
			</div>
			<div>
				<p class="text-muted-foreground mb-1 text-xs font-medium">Connection</p>
				<Sparkline
					{...args}
					class={undefined}
					data={[30, 45, 60, 20, 90, 75, 50]}
					variant="area"
					color="var(--kind-connection)"
					markLast
					ariaLabel="Minutes with people each day this week"
				/>
			</div>
			<div>
				<p class="text-muted-foreground mb-1 text-xs font-medium">Rest</p>
				<Sparkline
					{...args}
					class={undefined}
					data={sleepHours}
					color="var(--kind-rest)"
					band={{ min: 7, max: 9 }}
					ariaLabel="Hours slept each night this week"
				/>
			</div>
		</div>
	{/snippet}
</Story>
