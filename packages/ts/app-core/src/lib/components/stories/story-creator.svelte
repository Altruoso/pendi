<script lang="ts">
	import { onDestroy } from 'svelte';
	import { Button } from '@pendi/ui/button';
	import { Textarea } from '@pendi/ui/textarea';
	import { Progress } from '@pendi/ui/progress';
	import { toast } from 'svelte-sonner';
	import { STORY_CAPTION_MAX, type StoryAudience } from '@pendi/types';
	import { cn } from '@pendi/ui/utils';
	import MediaInput from './media-input.svelte';
	import StoryAudienceSelector from './story-audience-selector.svelte';
	import { captionLength, captionOverBy, captionTooLong } from './story-caption.js';
	import { postStory, type StoryUploadMeta } from '$lib/stories.svelte.js';
	import { errorMessage } from '$lib/error-message.js';
	import { SOCIAL_FALLBACK } from '$lib/social-copy.js';

	let { onposted }: { onposted?: () => void } = $props();

	/** Unique per instance: `aria-describedby` points at ONE element, and a story
	 *  creator can be mounted beside another (a page's composer and a modal's). */
	const uid = $props.id();
	const statusId = `story-caption-status-${uid}`;

	let file = $state<File | null>(null);
	let previewUrl = $state<string | null>(null);
	let meta = $state<StoryUploadMeta>({});
	let caption = $state('');
	let audience = $state<StoryAudience>({ allFriends: true, circleIds: [], userIds: [] });
	let posting = $state(false);
	let progress = $state(0);

	const isVideo = $derived(file?.type.startsWith('video/') ?? false);
	const len = $derived(captionLength(caption));
	const captionOver = $derived(captionOverBy(caption) > 0);
	// The count is noise on a two-word caption and reassurance on a long one, so
	// it arrives with the ceiling in sight rather than sitting there all along.
	const showCount = $derived(len > STORY_CAPTION_MAX - 40);
	// The caption is checked HERE rather than left to the server, because the
	// server only sees it after the media has finished uploading — a 50 MB video
	// spent on a refusal that arrives as a serialized validation array, which is
	// no reason at all by the time it reaches a person.
	const canPost = $derived(
		!!file &&
			!posting &&
			!captionOver &&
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
			toast.error(errorMessage(e, SOCIAL_FALLBACK.storyPost));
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
				<video src={previewUrl} class="max-h-72 w-full object-contain" controls muted></video>
			{:else}
				<img src={previewUrl} alt="Story preview" class="max-h-72 w-full object-contain" />
			{/if}
		</div>

		<!-- No `maxlength`: it would keep whatever prefix of a pasted caption fits
		     and drop the rest, silently, with nothing on screen and nothing
		     announced. The count appears as the ceiling comes into view and the
		     sentence once it's passed, so the words stay whole and the PERSON picks
		     which of them to cut.

		     The status line is always in the DOM, empty until it has something to
		     say: a live region added at the moment its text arrives is announced by
		     nothing. -->
		<div>
			<Textarea
				bind:value={caption}
				placeholder="Add a caption (optional)"
				class="resize-none"
				rows={2}
				disabled={posting}
				aria-invalid={captionOver}
				aria-describedby={statusId}
			/>
			<div
				id={statusId}
				aria-live="polite"
				class={cn('flex items-start gap-2', (captionOver || showCount) && 'mt-1')}
			>
				{#if captionOver}
					<p class="text-sm text-destructive">{captionTooLong}</p>
				{/if}
				{#if showCount}
					<p
						class={cn(
							'ml-auto shrink-0 text-xs tabular-nums',
							captionOver ? 'text-destructive' : 'text-muted-foreground'
						)}
					>
						{len}/{STORY_CAPTION_MAX}
					</p>
				{/if}
			</div>
		</div>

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
