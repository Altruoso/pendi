<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import CycleSummary from '$lib/components/cycle-summary.svelte';

	// Structurally the engine's CycleDonutModel: budgets share each minute
	// exactly once, the needs rows let one minute feed several needs at once.
	const SEGMENTS = [
		{ label: 'Sleep', minutes: 480, color: 'var(--kind-rest)' },
		{ label: 'Obligations', minutes: 450, color: 'var(--kind-work)' },
		{ label: 'You-time', minutes: 210, color: 'var(--kind-personal)' },
		{ label: 'Breaks & easing', minutes: 150, color: 'var(--kind-break)' },
		{ label: 'Movement', minutes: 60, color: 'var(--kind-movement)' },
		{ label: 'Connection', minutes: 90, color: 'var(--kind-connection)' }
	];
	const IDEAL = [
		{ label: 'Sleep', minutes: 480, color: 'var(--kind-rest)' },
		{ label: 'Obligations', minutes: 480, color: 'var(--kind-work)' },
		{ label: 'You-time', minutes: 240, color: 'var(--kind-personal)' },
		{ label: 'Breaks & easing', minutes: 120, color: 'var(--kind-break)' },
		{ label: 'Movement', minutes: 60, color: 'var(--kind-movement)' },
		{ label: 'Connection', minutes: 60, color: 'var(--kind-connection)' }
	];
	const LENSES = [
		{ label: 'Leisure', minutes: 165, color: 'var(--leisure)', name: 'leisure' },
		{ label: 'Mind', minutes: 90, color: 'var(--mind)', name: 'mind' },
		{ label: 'Body', minutes: 75, color: 'var(--kind-movement)', name: 'body' }
	];
	const NEED_ROWS = [
		{
			label: 'Sleep',
			color: 'var(--kind-rest)',
			value: 470,
			floor: 420,
			ceil: 540,
			target: 480,
			amount: '7¾h · target 8h',
			note: 'A steady week of nights.',
			src: 'logged',
			srcTitle: 'Read from your device'
		},
		{
			label: 'You-time',
			color: 'var(--kind-personal)',
			value: 200,
			floor: 120,
			ceil: 300,
			amount: '3¼h in the 2-5h band',
			src: 'yours',
			srcTitle: 'Your own target'
		},
		{
			label: 'Movement',
			color: 'var(--kind-movement)',
			value: 45,
			floor: 30,
			ceil: 90,
			target: 40,
			amount: '45m · target 40m',
			src: 'suggested',
			srcTitle: 'A suggested starting point'
		},
		{
			label: 'Obligations',
			color: 'var(--kind-work)',
			value: 560,
			ceil: 540,
			ceilingMode: true,
			amount: '9¼h against a 9h ceiling',
			note: 'A touch over today. Tomorrow sits lighter.'
		}
	];
	const MODEL = { segments: SEGMENTS, ideal: IDEAL, lenses: LENSES, needRows: NEED_ROWS };
	const DONUT_ONLY_MODEL = { segments: SEGMENTS };

	const { Story } = defineMeta({
		title: 'Components/CycleSummary',
		component: CycleSummary,
		tags: ['autodocs'],
		argTypes: {
			model: {
				control: 'object',
				description: "Structurally the engine's CycleDonutModel: segments, ideal, lenses, needRows"
			},
			centerTitle: { control: 'text' },
			centerSub: { control: 'text' },
			variant: {
				control: 'inline-radio',
				options: ['compact', 'full'],
				description: 'compact = donut only (the home tile); full = donut + needs bars'
			},
			size: { control: 'inline-radio', options: ['sm', 'md', 'lg'] },
			showBars: {
				control: 'boolean',
				description: "Overrides the variant's default for the needs bars"
			},
			ariaLabel: { control: 'text' },
			class: { control: 'text' }
		},
		args: {
			model: MODEL,
			centerTitle: '24h',
			centerSub: 'today',
			ariaLabel: 'How today holds its balance'
		}
	});
</script>

<Story name="Default" />

<Story name="Full" args={{ variant: 'full' }}>
	{#snippet template(args)}
		<div class="max-w-xl rounded-xl bg-card p-4">
			<CycleSummary {...args} />
		</div>
	{/snippet}
</Story>

<Story name="Small" args={{ size: 'sm' }} />

<Story name="Large" args={{ size: 'lg' }} />

<!-- showBars overrides the variant in both directions. -->
<Story name="Compact with bars" args={{ showBars: true }}>
	{#snippet template(args)}
		<div class="max-w-xl rounded-xl bg-card p-4">
			<CycleSummary {...args} />
		</div>
	{/snippet}
</Story>

<Story name="Full without bars" args={{ variant: 'full', showBars: false }} />

<!-- No lenses, no needs rows: the legend and bars simply stay away. -->
<Story name="Donut-only model" args={{ model: DONUT_ONLY_MODEL }} />
