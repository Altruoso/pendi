<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import CycleDonut from '$lib/components/cycle-donut.svelte';

	// A lived 24h, in --kind-* tokens so the wheel speaks the timeline's language.
	const DAY_SEGMENTS = [
		{ label: 'Sleep', minutes: 480, color: 'var(--kind-rest)' },
		{ label: 'Obligations', minutes: 450, color: 'var(--kind-work)' },
		{ label: 'You-time', minutes: 210, color: 'var(--kind-personal)' },
		{ label: 'Breaks & easing', minutes: 150, color: 'var(--kind-break)' },
		{ label: 'Movement', minutes: 60, color: 'var(--kind-movement)' },
		{ label: 'Connection', minutes: 90, color: 'var(--kind-connection)' }
	];

	// The shape the targets describe, rendered as the dashed inner ring.
	const IDEAL = [
		{ label: 'Sleep', minutes: 480, color: 'var(--kind-rest)' },
		{ label: 'Obligations', minutes: 480, color: 'var(--kind-work)' },
		{ label: 'You-time', minutes: 240, color: 'var(--kind-personal)' },
		{ label: 'Breaks & easing', minutes: 120, color: 'var(--kind-break)' },
		{ label: 'Movement', minutes: 60, color: 'var(--kind-movement)' },
		{ label: 'Connection', minutes: 60, color: 'var(--kind-connection)' }
	];

	// Cross-cutting lenses: minutes living inside the slices, not beside them.
	const LENSES = [
		{ label: 'Leisure', minutes: 165, color: 'var(--leisure)' },
		{ label: 'Mind', minutes: 90, color: 'var(--mind)' },
		{ label: 'Body', minutes: 75, color: 'var(--kind-movement)' }
	];

	const { Story } = defineMeta({
		title: 'Components/CycleDonut',
		component: CycleDonut,
		tags: ['autodocs'],
		argTypes: {
			segments: {
				control: 'object',
				description: 'Minutes per slice, drawn clockwise from the top; zeros are skipped'
			},
			ideal: {
				control: 'object',
				description: 'Optional reference distribution, rendered as a dashed inner ring'
			},
			lenses: {
				control: 'object',
				description: 'Cross-cutting lens minutes drawn end-to-end on one thin inner circle'
			},
			centerTitle: { control: 'text' },
			centerSub: { control: 'text' },
			ariaLabel: { control: 'text' },
			class: { control: 'text' }
		},
		args: {
			segments: DAY_SEGMENTS,
			centerTitle: '24h',
			centerSub: 'today',
			ariaLabel: 'Where the 24 hours went today'
		}
	});
</script>

<Story name="Default" />

<Story name="With ideal ring" args={{ ideal: IDEAL }} />

<Story name="With lenses" args={{ lenses: LENSES }} />

<Story
	name="Full detail"
	args={{ ideal: IDEAL, lenses: LENSES, centerTitle: 'Balanced', centerSub: 'nice and even' }}
/>

<Story name="No center text" args={{ centerTitle: '', centerSub: '' }} />

<!-- One slice fills the whole ring: a slow day that was mostly rest. -->
<Story
	name="Single slice"
	args={{
		segments: [{ label: 'Rest day', minutes: 1440, color: 'var(--kind-rest)' }],
		centerTitle: 'Rest',
		centerSub: 'well earned'
	}}
/>

<!-- Nothing placed yet: the quiet track still reads as a whole circle. -->
<Story name="Empty day" args={{ segments: [], centerTitle: 'Soon', centerSub: 'nothing yet' }} />

<Story name="Larger" args={{ ideal: IDEAL, lenses: LENSES, class: 'size-48' }} />
