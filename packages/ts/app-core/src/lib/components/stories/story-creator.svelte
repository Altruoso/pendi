<script lang="ts">
	import { onDestroy } from 'svelte';
	import { Button } from '@pendi/ui/button';
	import { Textarea } from '@pendi/ui/textarea';
	import { Progress } from '@pendi/ui/progress';
	import { toast } from 'svelte-sonner';
	import { STORY_CAPTION_MAX, type StoryAudience } from '@pendi/types';
	import MediaInput from './media-input.svelte';
	import StoryAudienceSelector from './story-audience-selector.svelte';
	import { postStory, type StoryUploadMeta } from '$lib/stories.svelte.js';

	let { onposted }: { onposted?: () => void } = $props();

	let file = $state<File | null>(null);
	let previewUrl = $state<string | null>(null);
	let meta = $state<StoryUploadMeta>({});
	let caption = $state('');
	let audience = $state<StoryAudience>({ allFriends: true, circleIds: [], userIds: [] });
	let posting = $state(false);
	let progress = $state(0);

	const isVideo = $derived(file?.type.startsWith('video/') ?? false);
	const canPost = $derived(
		!!file &&
			!posting &&
			(audience.allFriends || audience.circleIds.length > 0 || audience.userIds.length > 0)
	);

	function clearPreview() {
		if (previewUrl) URL.revokeObjectURL(previewUrl);
		previewUrl = null;
	}

	function onPicked(f: File, m: StoryUploadMeta) {
		clearPreview();
		file = f;
		meta = m;
		previewUrl = URL.createObjectURL(f);
	}

	function reset() {
		clearPreview();
		file = null;
		caption = '';
		meta = {};
		progress = 0;
	}

	async function post() {
		if (!file) return;
		posting = true;
		progress = 0;
		try {
			await postStory(file, meta, audience, caption.trim() || undefined, (f) => (progress = f));
			toast.success('Story shared 🧡');
			reset();
			onposted?.();
		} catch (e) {
			toast.error(e instanceof Error ? e.message : 'Could not post your story');
		} finally {
			posting = false;
		}
	}

	onDestroy(clearPreview);
</script>

{#if !file}
	<MediaInput onpicked={onPicked} />
{:else}
	<div class="space-y-4">
		<div class="overflow-hidden rounded-xl border bg-muted">
			{#if isVideo}
				<!-- svelte-ignore a11y_media_has_caption -->
				<video src={previewUrl} class="max-h-72 w-full object-contain" controls muted></video>
			{:else}
				<img src={previewUrl} alt="Story preview" class="max-h-72 w-full object-contain" />
			{/if}
		</div>

		<Textarea
			bind:value={caption}
			maxlength={STORY_CAPTION_MAX}
			placeholder="Add a caption (optional)"
			class="resize-none"
			rows={2}
			disabled={posting}
		/>

		<StoryAudienceSelector bind:value={audience} />

		{#if posting}
			<Progress value={Math.round(progress * 100)} max={100} />
		{/if}

		<div class="flex justify-between gap-2">
			<Button type="button" variant="ghost" onclick={reset} disabled={posting}>Change</Button>
			<Button type="button" onclick={post} disabled={!canPost}>
				{posting ? 'Sharing…' : 'Share story'}
			</Button>
		</div>
	</div>
{/if}
