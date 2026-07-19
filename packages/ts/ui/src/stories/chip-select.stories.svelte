<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import ChipSelect from '$lib/components/chip-select.svelte';

	const AMENITY_SUGGESTIONS = [
		'Yoga mat',
		'Balcony garden',
		'Coffee grinder',
		'Library card',
		'Running shoes',
		'Sketchbook',
		'Board games',
		'Reading nook'
	];

	const MANY_HOBBIES = [
		'Morning walks',
		'Watercolour',
		'Sourdough baking',
		'Birdwatching',
		'Crossword puzzles',
		'Climbing',
		'Journaling',
		'Pottery',
		'Film photography',
		'Trail running',
		'Houseplants',
		'Chess'
	];

	const { Story } = defineMeta({
		title: 'Components/ChipSelect',
		component: ChipSelect,
		tags: ['autodocs'],
		argTypes: {
			value: {
				control: false,
				description: 'Committed chips as a plain string[] (bindable)'
			},
			onValueChange: {
				control: false,
				description: 'Called with the next string[] after every add or remove'
			},
			suggestions: { control: 'object' },
			placeholder: { control: 'text' },
			max: { control: 'number' },
			allowCustom: { control: 'boolean' },
			normalize: {
				control: false,
				description:
					'Maps raw input to the committed value before adding (default trims). Demonstrated in the Normalized story.'
			},
			disabled: { control: 'boolean' },
			id: { control: 'text' },
			'aria-label': { control: 'text' },
			class: { control: 'text' }
		},
		args: {
			suggestions: AMENITY_SUGGESTIONS,
			placeholder: 'Add and press Enter',
			'aria-label': 'Comforts around you',
			class: 'max-w-md'
		}
	});
</script>

<script lang="ts">
	let comforts = $state<string[]>(['Yoga mat', 'Reading nook']);
	let comfortsLast = $state('nothing yet');
	let lowercaseTags = $state<string[]>(['stretching']);
</script>

<Story name="Default">
	{#snippet template(args)}
		<div class="space-y-2">
			<ChipSelect
				{...args}
				bind:value={comforts}
				onValueChange={(v) => (comfortsLast = `[${v.join(', ')}]`)}
			/>
			<p class="text-muted-foreground text-xs">Last onValueChange: {comfortsLast}</p>
		</div>
	{/snippet}
</Story>

<Story name="Empty" args={{ value: [], placeholder: 'What do you have within reach?' }} />

<Story
	name="Suggestions only"
	args={{
		value: ['Coffee grinder'],
		allowCustom: false,
		placeholder: 'Pick from the suggestions'
	}}
/>

<Story name="Capped at three" args={{ value: ['Yoga mat', 'Sketchbook', 'Board games'], max: 3 }} />

<Story
	name="Many chips wrapping"
	args={{ value: MANY_HOBBIES, suggestions: [], 'aria-label': 'Hobbies you enjoy' }}
/>

<Story
	name="Normalized to lowercase"
	args={{
		suggestions: [],
		placeholder: 'Typed in ANY case, kept lowercase',
		'aria-label': 'Activity tags'
	}}
>
	{#snippet template(args)}
		<ChipSelect
			{...args}
			bind:value={lowercaseTags}
			normalize={(raw) => raw.trim().toLowerCase()}
		/>
	{/snippet}
</Story>

<Story name="Disabled" args={{ value: ['Balcony garden', 'Library card'], disabled: true }} />
