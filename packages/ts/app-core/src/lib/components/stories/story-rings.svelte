<script lang="ts">
	import { onMount } from 'svelte';
	import * as Dialog from '@pendi/ui/dialog';
	import { toast } from 'svelte-sonner';
	import type { StoryGroup, StorySlide } from '@pendi/types';
	import { stories } from '$lib/stories.svelte.js';
	import StoryRing from './story-ring.svelte';
	import StoryAddButton from './story-add-button.svelte';
	import StoryCreator from './story-creator.svelte';
	import StoryViewer from './story-viewer.svelte';

	let creating = $state(false);
	let viewer = $state<{
		title: string;
		slides: StorySlide[];
		ownerView: boolean;
		authorId: string | null;
	} | null>(null);

	onMount(() => stories.start());

	function openGroup(group: StoryGroup) {
		viewer = {
			title: group.author.name,
			slides: group.slides,
			ownerView: false,
			authorId: group.author.id
		};
	}

	function openMine() {
		if (!stories.myStory.length) {
			creating = true;
			return;
		}
		viewer = { title: 'Your story', slides: stories.myStory, ownerView: true, authorId: null };
	}

	function onSeen(slideId: string) {
		if (viewer?.authorId) stories.markSeen(viewer.authorId, slideId);
	}

	async function onDelete(slideId: string) {
		try {
			await stories.deleteMine(slideId);
			toast.success('Story removed');
		} catch {
			toast.error('Could not remove that story');
		} finally {
			viewer = null;
		}
	}
</script>

{#if stories.feed.length > 0 || stories.hasMine || stories.loaded}
	<section class="mb-4">
		<div
			class="scroll-fade-x -mx-4 flex gap-3 overflow-x-auto px-4 pb-1 [scrollbar-width:none] [--scroll-fade:1rem] [&::-webkit-scrollbar]:hidden"
		>
			<StoryAddButton
				hasStory={stories.hasMine}
				onopen={openMine}
				oncreate={() => (creating = true)}
			/>
			{#each stories.feed as group (group.author.id)}
				<StoryRing {group} onopen={() => openGroup(group)} />
			{/each}
		</div>
	</section>
{/if}

<Dialog.Root open={creating} onOpenChange={(v) => (creating = v)}>
	<Dialog.Content class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>Add to your story</Dialog.Title>
			<Dialog.Description>Shared for 24 hours with the people you choose.</Dialog.Description>
		</Dialog.Header>
		{#if creating}
			<StoryCreator onposted={() => (creating = false)} />
		{/if}
	</Dialog.Content>
</Dialog.Root>

{#if viewer}
	<StoryViewer
		title={viewer.title}
		slides={viewer.slides}
		ownerView={viewer.ownerView}
		onclose={() => (viewer = null)}
		onseen={onSeen}
		ondelete={onDelete}
	/>
{/if}
