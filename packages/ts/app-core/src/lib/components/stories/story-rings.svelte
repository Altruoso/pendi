<script lang="ts">
	import { onMount } from 'svelte';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import { toast } from 'svelte-sonner';
	import type { StoryGroup, StorySlide } from '@pendi/types';
	import { stories } from '$lib/stories.svelte.js';
	import StoryRing from './story-ring.svelte';
	import StoryAddButton from './story-add-button.svelte';
	import StoryCreator from './story-creator.svelte';
	import StoryViewer from './story-viewer.svelte';

	let creating = $state(false);
	let viewer = $state<{
		groups: { title: string; authorId: string | null; slides: StorySlide[] }[];
		startIndex: number;
		ownerView: boolean;
	} | null>(null);

	onMount(() => stories.start());

	function openGroup(group: StoryGroup) {
		// A snapshot, so the viewer rolls into the next author with unseen stories
		// when these slides end and a mid-view refresh cannot shift the list.
		const feedGroups = stories.feed.map((g) => ({
			title: g.author.name,
			authorId: g.author.id as string | null,
			slides: g.slides
		}));
		viewer = {
			groups: feedGroups,
			startIndex: Math.max(
				0,
				feedGroups.findIndex((g) => g.authorId === group.author.id)
			),
			ownerView: false
		};
	}

	function openMine() {
		if (!stories.myStory.length) {
			creating = true;
			return;
		}
		viewer = {
			groups: [{ title: 'Your story', authorId: null, slides: stories.myStory }],
			startIndex: 0,
			ownerView: true
		};
	}

	function onSeen(authorId: string, slideId: string) {
		stories.markSeen(authorId, slideId);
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

<!-- An input surface, so it takes the platform-aware shell (AI.md). -->
<ResponsiveModal
	open={creating}
	onOpenChange={(v) => (creating = v)}
	title="Add to your story"
	description="Shared for 24 hours with the people you choose."
	class="sm:max-w-md"
>
	{#if creating}
		<StoryCreator onposted={() => (creating = false)} />
	{/if}
</ResponsiveModal>

{#if viewer}
	<StoryViewer
		groups={viewer.groups}
		startIndex={viewer.startIndex}
		ownerView={viewer.ownerView}
		onclose={() => (viewer = null)}
		onseen={onSeen}
		ondelete={onDelete}
	/>
{/if}
