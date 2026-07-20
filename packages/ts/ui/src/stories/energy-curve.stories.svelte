<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import type { EnergyPoint } from '@pendi/types';
	import EnergyCurve from '$lib/components/energy-curve.svelte';

	// A gentle lark's day: up at 6:30, a strong morning, the after-lunch dip,
	// a second wind before dinner, winding down by 22:00. Minutes since
	// midnight; value 0-1.
	const LARK_DAY: EnergyPoint[] = [
		{ minutes: 390, value: 0.25 },
		{ minutes: 480, value: 0.55 },
		{ minutes: 570, value: 0.9 },
		{ minutes: 690, value: 0.75 },
		{ minutes: 810, value: 0.4 },
		{ minutes: 930, value: 0.6 },
		{ minutes: 1020, value: 0.7 },
		{ minutes: 1170, value: 0.5 },
		{ minutes: 1320, value: 0.25 },
		{ minutes: 1410, value: 0.1 }
	];

	// A night owl: slow morning, cresting through the evening.
	const OWL_DAY: EnergyPoint[] = [
		{ minutes: 540, value: 0.15 },
		{ minutes: 660, value: 0.35 },
		{ minutes: 780, value: 0.5 },
		{ minutes: 900, value: 0.55 },
		{ minutes: 1050, value: 0.75 },
		{ minutes: 1200, value: 0.9 },
		{ minutes: 1320, value: 0.8 },
		{ minutes: 1425, value: 0.45 }
	];

	const { Story } = defineMeta({
		title: 'Components/EnergyCurve',
		component: EnergyCurve,
		tags: ['autodocs'],
		argTypes: {
			points: {
				control: 'object',
				description: 'EnergyPoint[]: minutes since midnight (0-1439) and value (0-1)'
			},
			startMin: {
				control: { type: 'number', min: 0, max: 1439, step: 30 },
				description: 'Visible window start (minutes), shared with the timeline for alignment'
			},
			endMin: {
				control: { type: 'number', min: 1, max: 1440, step: 30 },
				description: 'Visible window end (minutes)'
			},
			class: { control: 'text' }
		},
		args: {
			points: LARK_DAY
		}
	});
</script>

<!-- The curve fills its container (time runs down, energy bulges right),
     so every story gives it a sized, token-styled box. -->

<Story name="Default">
	{#snippet template(args)}
		<div class="h-80 w-28 rounded-xl border border-border bg-card p-2">
			<EnergyCurve {...args} />
		</div>
	{/snippet}
</Story>

<Story name="Waking window" args={{ startMin: 360, endMin: 1380 }}>
	{#snippet template(args)}
		<div class="h-80 w-28 rounded-xl border border-border bg-card p-2">
			<EnergyCurve {...args} />
		</div>
	{/snippet}
</Story>

<Story name="Night owl" args={{ points: OWL_DAY, startMin: 480, endMin: 1440 }}>
	{#snippet template(args)}
		<div class="h-80 w-28 rounded-xl border border-border bg-card p-2">
			<EnergyCurve {...args} />
		</div>
	{/snippet}
</Story>

<!-- The production posture: a thin rail riding beside the day timeline. -->
<Story name="Timeline rail">
	{#snippet template(args)}
		<div class="flex h-96 gap-2">
			<div class="w-10">
				<EnergyCurve {...args} />
			</div>
			<div class="flex-1 rounded-xl border border-dashed border-border bg-card p-3">
				<p class="text-xs text-muted-foreground">The day's timeline would sit here.</p>
			</div>
		</div>
	{/snippet}
</Story>

<!-- A single reading draws no area and no visible line; the svg stays quiet. -->
<Story name="Single reading" args={{ points: [{ minutes: 720, value: 0.6 }] }}>
	{#snippet template(args)}
		<div class="h-80 w-28 rounded-xl border border-dashed border-border bg-card p-2">
			<EnergyCurve {...args} />
		</div>
	{/snippet}
</Story>

<Story name="No data" args={{ points: [] }}>
	{#snippet template(args)}
		<div class="h-80 w-28 rounded-xl border border-dashed border-border bg-card p-2">
			<EnergyCurve {...args} />
		</div>
	{/snippet}
</Story>
