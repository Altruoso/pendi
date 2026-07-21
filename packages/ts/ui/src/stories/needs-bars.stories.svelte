<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import NeedsBars, { type NeedRow } from '$lib/components/needs-bars.svelte';

	// A day's needs, overlap-honest: one minute can feed several needs at once.
	const todayNeeds: NeedRow[] = [
		{
			label: 'You-time',
			color: 'var(--kind-personal)',
			value: 95,
			floor: 60,
			ceil: 150,
			target: 90,
			amount: '1½h today · aiming for about 1½h',
			note: 'The quiet hour after dinner counts too.',
			src: 'yours',
			srcTitle: 'From the quota you set'
		},
		{
			label: 'Connection',
			color: 'var(--kind-connection)',
			value: 45,
			floor: 30,
			ceil: 120,
			amount: '45m with people',
			src: 'logged',
			srcTitle: 'From today’s plan'
		},
		{
			label: 'Movement',
			color: 'var(--kind-movement)',
			value: 20,
			floor: 25,
			ceil: 90,
			target: 40,
			amount: '20m so far · a short walk would land it',
			note: 'Even ten minutes outside moves the needle.',
			src: 'suggested',
			srcTitle: 'A gentle default; edit it any time'
		},
		{
			label: 'Rest',
			color: 'var(--kind-rest)',
			value: 70,
			floor: 45,
			ceil: 120,
			amount: '1h10 of downtime'
		}
	];

	const { Story } = defineMeta({
		title: 'Components/NeedsBars',
		component: NeedsBars,
		tags: ['autodocs'],
		argTypes: {
			rows: {
				control: 'object',
				description: 'One NeedRow per need: value against a soft band or a ceiling'
			},
			class: { control: 'text' }
		},
		args: {
			rows: todayNeeds,
			class: 'max-w-md'
		}
	});
</script>

<Story name="Default" />

<Story
	name="Past the band"
	args={{
		rows: [
			{
				label: 'Leisure',
				color: 'var(--kind-rest)',
				value: 200,
				floor: 45,
				ceil: 120,
				target: 90,
				amount: '3h20 today · the band tops out at 2h',
				note: 'The stretch past the band renders hollow. An observation, not an alarm.'
			}
		]
	}}
/>

<Story
	name="Ceiling mode"
	args={{
		rows: [
			{
				label: 'Obligations',
				color: 'var(--kind-work)',
				value: 430,
				ceil: 480,
				ceilingMode: true,
				amount: '7h10 of an 8h ceiling',
				note: 'Under the ceiling is the good place to be.',
				src: 'yours',
				srcTitle: 'From the quota you set'
			},
			{
				label: 'Obligations, over',
				color: 'var(--kind-work)',
				value: 540,
				ceil: 480,
				ceilingMode: true,
				amount: '9h against an 8h ceiling',
				note: 'A long day. Tomorrow can be softer.'
			}
		]
	}}
/>

<Story
	name="Plain bars"
	args={{
		rows: [
			{
				label: 'Meals',
				color: 'var(--kind-break)',
				value: 85,
				amount: '1h25 around food'
			},
			{
				label: 'Movement',
				color: 'var(--kind-movement)',
				value: 35,
				amount: '35m on your feet'
			}
		]
	}}
/>

<Story
	name="Single need"
	args={{
		rows: [
			{
				label: 'Connection',
				color: 'var(--kind-connection)',
				value: 60,
				floor: 30,
				ceil: 120,
				target: 60,
				amount: '1h with people · right on target'
			}
		]
	}}
/>

<Story name="No rows" args={{ rows: [] }}>
	{#snippet template(args)}
		<!-- With nothing to show the component renders nothing; the frame proves it. -->
		<div class="border-border bg-card max-w-md rounded-xl border p-4">
			<p class="text-muted-foreground mb-2 text-xs">Needs will appear once the day has a plan.</p>
			<NeedsBars {...args} />
		</div>
	{/snippet}
</Story>
