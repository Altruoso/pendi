<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import SectionHeader from '$lib/components/section-header.svelte';
	import { Sparkles } from '@lucide/svelte';

	const { Story } = defineMeta({
		title: 'Components/SectionHeader',
		component: SectionHeader,
		tags: ['autodocs'],
		argTypes: {
			icon: { control: false, description: 'Lucide icon component rendered before the title' },
			title: { control: 'text' },
			subtitle: { control: 'text' },
			level: { control: 'inline-radio', options: [2, 3] },
			actions: { control: false, description: 'Trailing actions snippet' },
			class: { control: 'text' }
		},
		args: {
			title: 'Your rhythms',
			subtitle: 'The recurring practices that shape your week.'
		}
	});
</script>

<script lang="ts">
	import { Button } from '$lib/components/ui/button/index.js';
</script>

<Story name="Default" />

<Story name="With icon" args={{ icon: Sparkles }} />

<Story name="Level 3" args={{ level: 3, title: 'A quieter subsection' }} />

<Story name="Title only" args={{ subtitle: undefined }} />

<Story name="With actions">
	{#snippet template(args)}
		<SectionHeader {...args}>
			{#snippet actions()}
				<Button size="sm" variant="outline">+ Add</Button>
			{/snippet}
		</SectionHeader>
	{/snippet}
</Story>
