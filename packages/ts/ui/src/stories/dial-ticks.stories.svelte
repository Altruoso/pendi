<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import DialTicks from '$lib/components/dial-ticks.svelte';

	type TickArgs = { size?: number; R?: number };

	// DialTicks is the shared 24h tick ring + 6-hour numerals worn by every
	// clock-face dial (clock-range-dial, sleep-schedule-ring). It renders SVG
	// elements only, so every story hosts it inside an <svg> the way a parent
	// dial would, with the same card face circle underneath.
	const { Story } = defineMeta({
		title: 'Components/DialTicks',
		component: DialTicks,
		tags: ['autodocs'],
		argTypes: {
			size: {
				control: { type: 'range', min: 120, max: 360, step: 20 },
				description: 'Side of the square viewBox the parent dial draws in'
			},
			R: {
				control: 'number',
				description: 'Ring radius the ticks hug; parent dials use size / 2 - 24'
			}
		},
		args: {
			size: 240,
			R: 96
		}
	});
</script>

{#snippet template(args: TickArgs)}
	{@const size = args.size ?? 240}
	{@const R = args.R ?? 96}
	<svg
		viewBox="0 0 {size} {size}"
		width={size}
		height={size}
		class="max-w-full overflow-visible"
		role="img"
		aria-label="24 hour tick ring"
	>
		<circle
			cx={size / 2}
			cy={size / 2}
			r={R + 14}
			class="fill-card stroke-border"
			stroke-width="1.5"
		/>
		<DialTicks {size} {R} />
	</svg>
{/snippet}

<!-- The standard face: hour ticks every 60 minutes, heavier marks and
     numerals at 0, 6, 12 and 18. -->
<Story name="Default" {template} />

<!-- The geometry a small widget dial wears: everything scales off size and R. -->
<Story name="Compact" args={{ size: 160, R: 56 }} {template} />

<Story name="Large" args={{ size: 320, R: 136 }} {template} />
