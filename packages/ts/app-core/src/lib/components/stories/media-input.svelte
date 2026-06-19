<script lang="ts">
	import { Button } from '@pendi/ui/button';
	import { Camera, Image as ImageIcon } from '@lucide/svelte';
	import { STORY_MAX_BYTES, STORY_MAX_VIDEO_SECONDS, STORY_MIME } from '@pendi/types';
	import type { StoryUploadMeta } from '$lib/stories.svelte.js';

	let { onpicked }: { onpicked: (file: File, meta: StoryUploadMeta) => void } = $props();

	let galleryInput = $state<HTMLInputElement | null>(null);
	let cameraInput = $state<HTMLInputElement | null>(null);
	let error = $state<string | null>(null);

	const accept = STORY_MIME.join(',');
	const allowed: readonly string[] = STORY_MIME;

	/** Read dimensions (and, for video, duration) without uploading. */
	function probe(file: File): Promise<StoryUploadMeta> {
		const url = URL.createObjectURL(file);
		if (file.type.startsWith('video/')) {
			return new Promise((resolve, reject) => {
				const v = document.createElement('video');
				v.preload = 'metadata';
				v.onloadedmetadata = () => {
					const meta = {
						width: v.videoWidth || undefined,
						height: v.videoHeight || undefined,
						durationSeconds: Math.round(v.duration)
					};
					URL.revokeObjectURL(url);
					resolve(meta);
				};
				v.onerror = () => {
					URL.revokeObjectURL(url);
					reject(new Error('bad video'));
				};
				v.src = url;
			});
		}
		return new Promise((resolve, reject) => {
			const img = new Image();
			img.onload = () => {
				URL.revokeObjectURL(url);
				resolve({ width: img.naturalWidth, height: img.naturalHeight });
			};
			img.onerror = () => {
				URL.revokeObjectURL(url);
				reject(new Error('bad image'));
			};
			img.src = url;
		});
	}

	async function onSelected(e: Event) {
		const input = e.target as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		error = null;
		if (!allowed.includes(file.type)) {
			error = 'Use a JPEG, PNG or WebP image, or an MP4 video.';
			return;
		}
		if (file.size > STORY_MAX_BYTES) {
			error = 'That file is over 50 MB.';
			return;
		}
		try {
			const meta = await probe(file);
			if (meta.durationSeconds && meta.durationSeconds > STORY_MAX_VIDEO_SECONDS) {
				error = `Videos can be up to ${STORY_MAX_VIDEO_SECONDS} seconds.`;
				return;
			}
			onpicked(file, meta);
		} catch {
			error = "Couldn't read that file — try another.";
		}
	}
</script>

<div class="space-y-3">
	<input bind:this={galleryInput} type="file" {accept} class="hidden" onchange={onSelected} />
	<input
		bind:this={cameraInput}
		type="file"
		accept="image/*,video/*"
		capture="environment"
		class="hidden"
		onchange={onSelected}
	/>
	<div class="flex gap-2">
		<Button
			type="button"
			variant="outline"
			class="flex-1 gap-2"
			onclick={() => cameraInput?.click()}
		>
			<Camera class="size-4" /> Camera
		</Button>
		<Button
			type="button"
			variant="outline"
			class="flex-1 gap-2"
			onclick={() => galleryInput?.click()}
		>
			<ImageIcon class="size-4" /> Gallery
		</Button>
	</div>
	{#if error}
		<p class="text-xs text-destructive">{error}</p>
	{/if}
	<p class="text-xs text-muted-foreground">
		Photo or video · up to 50 MB · video up to {STORY_MAX_VIDEO_SECONDS}s.
	</p>
</div>
