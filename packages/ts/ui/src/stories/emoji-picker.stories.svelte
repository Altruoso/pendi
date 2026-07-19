<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import EmojiPicker from '$lib/components/emoji-picker.svelte';

	const { Story } = defineMeta({
		title: 'Components/EmojiPicker',
		component: EmojiPicker,
		tags: ['autodocs'],
		argTypes: {
			value: {
				control: 'text',
				description: 'The currently chosen glyph, shown in the trigger'
			},
			onSelect: {
				control: false,
				description: 'Called with the chosen unicode glyph. Demonstrated in the Default story.'
			},
			class: { control: 'text', description: 'Extra classes for the trigger button' },
			placeholder: {
				control: 'text',
				description: 'Faint glyph shown in the trigger when nothing is chosen yet'
			},
			title: { control: 'text' }
		},
		args: {
			onSelect: () => {},
			title: 'Pick an emoji'
		}
	});
</script>

<script lang="ts">
	let rhythmGlyph = $state<string | undefined>('🌿');
</script>

<Story name="Default">
	{#snippet template(args)}
		<div class="flex items-center gap-3">
			<EmojiPicker {...args} value={rhythmGlyph} onSelect={(emoji) => (rhythmGlyph = emoji)} />
			<p class="text-muted-foreground text-sm">
				{rhythmGlyph ? `Your evening rhythm wears ${rhythmGlyph}` : 'Give this rhythm a glyph'}
			</p>
		</div>
	{/snippet}
</Story>

<Story name="Empty" args={{ value: undefined }} />

<Story name="Custom placeholder" args={{ value: undefined, placeholder: '✨' }} />

<Story name="Custom title" args={{ value: '💧', title: 'Choose a glyph for this tracker' }} />

<Story name="Styled trigger" args={{ value: '🔥', class: 'size-12 rounded-full text-2xl' }} />
