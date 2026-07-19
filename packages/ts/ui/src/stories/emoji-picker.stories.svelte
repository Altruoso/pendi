<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import type { ComponentProps } from 'svelte';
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
				description:
					'Called with the chosen unicode glyph; every story reads the pick back into a caption.'
			},
			class: { control: 'text', description: 'Extra classes for the trigger button' },
			placeholder: {
				control: 'text',
				description: 'Faint glyph shown in the trigger when nothing is chosen yet'
			},
			title: { control: 'text' }
		},
		args: {
			title: 'Pick an emoji'
		}
	});
</script>

<script lang="ts">
	let rhythmGlyph = $state<string | undefined>('🌿');
	let pickedGlyph = $state<string | undefined>(undefined);
</script>

<!-- Shared args-driven render for the variant stories: keeps each story's
     distinguishing args, but a pick still lands somewhere visible. -->
{#snippet picked(args: ComponentProps<typeof EmojiPicker>)}
	<div class="flex items-center gap-3">
		<EmojiPicker
			{...args}
			value={pickedGlyph ?? args.value}
			onSelect={(emoji) => (pickedGlyph = emoji)}
		/>
		<p class="text-muted-foreground text-sm">
			{pickedGlyph ? `Last onSelect: ${pickedGlyph}` : 'Pick an emoji and it lands here'}
		</p>
	</div>
{/snippet}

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

<Story name="Empty" args={{ value: undefined }} template={picked} />

<Story name="Custom placeholder" args={{ value: undefined, placeholder: '✨' }} template={picked} />

<Story
	name="Custom title"
	args={{ value: '💧', title: 'Choose a glyph for this tracker' }}
	template={picked}
/>

<Story
	name="Styled trigger"
	args={{ value: '🔥', class: 'size-12 rounded-full text-2xl' }}
	template={picked}
/>
