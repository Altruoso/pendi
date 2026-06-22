<script lang="ts">
	import { onMount } from 'svelte';
	import { X, ChevronLeft, ChevronRight } from '@lucide/svelte';
	import type { MessageMedia } from '@pendi/types';

	// Fullscreen viewer for a message's image/video attachments. Keyboard: Esc
	// closes, ←/→ navigate. Clicking the backdrop closes.
	let {
		items,
		startIndex = 0,
		onclose
	}: { items: MessageMedia[]; startIndex?: number; onclose: () => void } = $props();

	let index = $state(startIndex);
	// Clamp on read so a shrunk items[] (e.g. a live patch dropped an attachment)
	// can never index past the end and render a blank viewer.
	const current = $derived(items[Math.min(index, items.length - 1)]);

	function prev() {
		if (index > 0) index -= 1;
	}
	function next() {
		if (index < items.length - 1) index += 1;
	}

	onMount(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') onclose();
			else if (e.key === 'ArrowLeft') prev();
			else if (e.key === 'ArrowRight') next();
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	});
</script>

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	class="fixed inset-0 z-[100] flex items-center justify-center bg-black/90 backdrop-blur-sm"
	onclick={onclose}
>
	<div class="absolute top-0 right-0 left-0 flex items-center gap-3 p-4">
		<span class="flex-1 truncate text-sm text-white/80">
			{current?.filename ?? current?.title ?? ''}
		</span>
		{#if items.length > 1}
			<span class="text-xs text-white/60">{index + 1} / {items.length}</span>
		{/if}
		<button
			type="button"
			onclick={onclose}
			aria-label="Close"
			class="rounded-full bg-white/10 p-2 text-white transition-colors hover:bg-white/20"
		>
			<X class="size-5" />
		</button>
	</div>

	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		class="flex h-full w-full items-center justify-center p-6"
		onclick={(e) => e.stopPropagation()}
	>
		{#if current?.kind === 'video' || current?.kind === 'clip'}
			<!-- svelte-ignore a11y_media_has_caption -->
			<video
				src={current.mp4Url ?? current.url}
				controls
				autoplay
				playsinline
				class="max-h-full max-w-full rounded-lg"
			></video>
		{:else if current}
			<img
				src={current.url}
				alt={current.title ?? current.filename ?? ''}
				class="max-h-full max-w-full rounded-lg object-contain"
			/>
		{/if}
	</div>

	{#if index > 0}
		<!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
		<button
			type="button"
			aria-label="Previous"
			class="absolute top-1/2 left-2 -translate-y-1/2 rounded-full bg-white/10 p-2 text-white hover:bg-white/20"
			onclick={(e) => {
				e.stopPropagation();
				prev();
			}}
		>
			<ChevronLeft class="size-6" />
		</button>
	{/if}
	{#if index < items.length - 1}
		<button
			type="button"
			aria-label="Next"
			class="absolute top-1/2 right-2 -translate-y-1/2 rounded-full bg-white/10 p-2 text-white hover:bg-white/20"
			onclick={(e) => {
				e.stopPropagation();
				next();
			}}
		>
			<ChevronRight class="size-6" />
		</button>
	{/if}
</div>
