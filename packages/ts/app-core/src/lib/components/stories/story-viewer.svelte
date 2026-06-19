<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { X, Trash2, Volume2, VolumeX, Eye, ChevronLeft, ChevronRight } from '@lucide/svelte';
	import type { StorySlide } from '@pendi/types';

	type ViewerSlide = StorySlide & { viewerCount?: number };

	let {
		title,
		slides,
		ownerView = false,
		onclose,
		onseen,
		ondelete
	}: {
		title: string;
		slides: ViewerSlide[];
		ownerView?: boolean;
		onclose: () => void;
		onseen?: (slideId: string) => void;
		ondelete?: (slideId: string) => void;
	} = $props();

	const IMAGE_MS = 5000;

	let index = $state(0);
	let progress = $state(0); // 0..1 of the current slide
	let paused = $state(false);
	let muted = $state(true);
	let videoEl = $state<HTMLVideoElement | null>(null);

	const current = $derived(slides[index] as ViewerSlide | undefined);

	let raf = 0;
	let lastTs = 0;

	function loop(ts: number) {
		const dt = lastTs ? ts - lastTs : 0;
		lastTs = ts;
		if (!paused && current) {
			if (current.kind === 'video') {
				if (videoEl && videoEl.duration > 0) progress = videoEl.currentTime / videoEl.duration;
			} else {
				progress = Math.min(1, progress + dt / IMAGE_MS);
				if (progress >= 1) {
					next();
					return;
				}
			}
		}
		raf = requestAnimationFrame(loop);
	}

	function next() {
		if (index < slides.length - 1) {
			index += 1;
		} else {
			onclose();
		}
	}
	function prev() {
		if (index > 0) index -= 1;
		else progress = 0;
	}

	function togglePause() {
		paused = !paused;
		if (current?.kind === 'video' && videoEl) {
			if (paused) videoEl.pause();
			else void videoEl.play();
		}
	}

	// Reset + mark-seen whenever the active slide changes.
	$effect(() => {
		void index;
		progress = 0;
		paused = false;
		if (current && !ownerView) onseen?.(current.id);
	});

	function onKey(e: KeyboardEvent) {
		if (e.key === 'Escape') onclose();
		else if (e.key === 'ArrowRight') next();
		else if (e.key === 'ArrowLeft') prev();
	}

	onMount(() => {
		raf = requestAnimationFrame(loop);
		window.addEventListener('keydown', onKey);
	});
	onDestroy(() => {
		if (raf) cancelAnimationFrame(raf);
		window.removeEventListener('keydown', onKey);
	});
</script>

<div
	class="fixed inset-0 z-50 flex flex-col bg-black/95 text-white"
	role="dialog"
	aria-modal="true"
>
	<!-- Per-slide progress bars -->
	<div class="flex gap-1 px-3 pt-3">
		{#each slides as _s, i (i)}
			<div class="h-0.5 flex-1 overflow-hidden rounded-full bg-white/30">
				<div
					class="h-full bg-white transition-[width] duration-100 ease-linear"
					style="width: {i < index ? 100 : i === index ? progress * 100 : 0}%"
				></div>
			</div>
		{/each}
	</div>

	<!-- Header -->
	<div class="flex items-center justify-between px-4 py-3">
		<span class="truncate text-sm font-medium">{title}</span>
		<div class="flex items-center gap-1">
			{#if current?.kind === 'video'}
				<button
					type="button"
					class="rounded-full p-2 hover:bg-white/10"
					aria-label={muted ? 'Unmute' : 'Mute'}
					onclick={() => (muted = !muted)}
				>
					{#if muted}<VolumeX class="size-5" />{:else}<Volume2 class="size-5" />{/if}
				</button>
			{/if}
			{#if ownerView && current && ondelete}
				<button
					type="button"
					class="rounded-full p-2 text-red-300 hover:bg-white/10"
					aria-label="Delete story"
					onclick={() => ondelete?.(current.id)}
				>
					<Trash2 class="size-5" />
				</button>
			{/if}
			<button
				type="button"
				class="rounded-full p-2 hover:bg-white/10"
				aria-label="Close"
				onclick={onclose}
			>
				<X class="size-5" />
			</button>
		</div>
	</div>

	<!-- Media -->
	<div class="relative flex-1 overflow-hidden">
		{#if current?.kind === 'video'}
			<!-- svelte-ignore a11y_media_has_caption -->
			<video
				bind:this={videoEl}
				src={current.mediaUrl}
				class="h-full w-full object-contain"
				{muted}
				autoplay
				playsinline
				onended={next}
			></video>
		{:else if current}
			<img src={current.mediaUrl} alt="" class="h-full w-full object-contain" />
		{/if}

		<!-- Tap zones: left = prev, middle = pause, right = next -->
		<button
			type="button"
			class="absolute inset-y-0 left-0 w-1/3"
			aria-label="Previous"
			onclick={prev}
		></button>
		<button
			type="button"
			class="absolute inset-y-0 left-1/3 w-1/3"
			aria-label={paused ? 'Resume' : 'Pause'}
			onclick={togglePause}
		></button>
		<button type="button" class="absolute inset-y-0 right-0 w-1/3" aria-label="Next" onclick={next}
		></button>

		<!-- Desktop chevrons -->
		<button
			type="button"
			class="absolute top-1/2 left-2 hidden -translate-y-1/2 rounded-full bg-black/40 p-1.5 hover:bg-black/60 sm:block"
			aria-label="Previous"
			onclick={prev}
		>
			<ChevronLeft class="size-5" />
		</button>
		<button
			type="button"
			class="absolute top-1/2 right-2 hidden -translate-y-1/2 rounded-full bg-black/40 p-1.5 hover:bg-black/60 sm:block"
			aria-label="Next"
			onclick={next}
		>
			<ChevronRight class="size-5" />
		</button>
	</div>

	<!-- Footer: caption + (owner) viewer count -->
	<div class="min-h-12 px-4 py-3 text-sm">
		{#if current?.caption}
			<p class="text-center">{current.caption}</p>
		{/if}
		{#if ownerView && current?.viewerCount !== undefined}
			<p class="mt-1 flex items-center justify-center gap-1.5 text-xs text-white/70">
				<Eye class="size-3.5" />
				{current.viewerCount}
				{current.viewerCount === 1 ? 'view' : 'views'}
			</p>
		{/if}
	</div>
</div>
