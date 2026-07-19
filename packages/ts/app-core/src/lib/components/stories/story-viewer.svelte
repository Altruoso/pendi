<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { X, Trash2, Volume2, VolumeX, Eye, ChevronLeft, ChevronRight } from '@lucide/svelte';
	import type { StorySlide } from '@pendi/types';

	type ViewerSlide = StorySlide & { viewerCount?: number };
	/** One author's run of slides. `authorId` is null for the owner's own story. */
	type ViewerGroup = { title: string; authorId: string | null; slides: ViewerSlide[] };

	let {
		groups,
		startIndex = 0,
		ownerView = false,
		onclose,
		onseen,
		ondelete
	}: {
		/** The whole feed — when one author's slides end, the viewer rolls into
		 *  the next author with something unseen instead of closing. */
		groups: ViewerGroup[];
		/** Which author's story to open first. */
		startIndex?: number;
		ownerView?: boolean;
		onclose: () => void;
		onseen?: (authorId: string, slideId: string) => void;
		ondelete?: (slideId: string) => void;
	} = $props();

	const IMAGE_MS = 5000;

	let groupIndex = $state(Math.min(Math.max(startIndex, 0), Math.max(groups.length - 1, 0)));
	let index = $state(0);
	let progress = $state(0); // 0..1 of the current slide
	let paused = $state(false);
	let muted = $state(true);
	let videoEl = $state<HTMLVideoElement | null>(null);
	let imgEl = $state<HTMLImageElement | null>(null);
	// The image auto-advance timer waits for the image to actually load, so a
	// slow connection isn't charged viewing time for a blank frame.
	let imgLoaded = $state(false);

	const group = $derived(groups[groupIndex] as ViewerGroup | undefined);
	const slides = $derived(group?.slides ?? []);
	const current = $derived(slides[index] as ViewerSlide | undefined);

	let raf = 0;
	let lastTs = 0;

	function loop(ts: number) {
		const dt = lastTs ? ts - lastTs : 0;
		lastTs = ts;
		if (!paused && !dragging && current) {
			if (current.kind === 'video') {
				if (videoEl && videoEl.duration > 0) progress = videoEl.currentTime / videoEl.duration;
			} else if (imgLoaded) {
				progress = Math.min(1, progress + dt / IMAGE_MS);
				if (progress >= 1) next();
			}
		}
		// Always keep the chain alive — if next() closed the viewer, unmount
		// cancels this frame in onDestroy.
		raf = requestAnimationFrame(loop);
	}

	function next() {
		if (index < slides.length - 1) {
			index += 1;
			return;
		}
		// This author's run is done — roll into the next story with something
		// unseen, or close when everything ahead has been seen.
		for (let g = groupIndex + 1; g < groups.length; g++) {
			const firstUnseen = groups[g].slides.findIndex((s) => !s.seen);
			if (firstUnseen >= 0) {
				groupIndex = g;
				index = firstUnseen;
				return;
			}
		}
		onclose();
	}
	function prev() {
		if (index > 0) {
			index -= 1;
		} else if (groupIndex > 0) {
			const g = groupIndex - 1;
			groupIndex = g;
			index = Math.max(0, groups[g].slides.length - 1);
		} else {
			progress = 0;
		}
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
		void groupIndex;
		void index;
		progress = 0;
		paused = false;
		imgLoaded = false;
		// A cached image can already be complete without re-firing `onload`.
		queueMicrotask(() => {
			if (imgEl && imgEl.complete && imgEl.naturalWidth > 0) imgLoaded = true;
		});
		const g = group;
		const c = current;
		if (g?.authorId && c && !ownerView) onseen?.(g.authorId, c.id);
	});

	function onKey(e: KeyboardEvent) {
		if (e.key === 'Escape') onclose();
		else if (e.key === 'ArrowRight') next();
		else if (e.key === 'ArrowLeft') prev();
	}

	// Swipe down to dismiss (touch): the viewer follows the finger, then closes
	// past the threshold or springs back.
	const DISMISS_PX = 90;
	let dragStartY = $state<number | null>(null);
	let dragY = $state(0);
	const dragging = $derived(dragStartY !== null && dragY > 8);

	function onTouchStart(e: TouchEvent) {
		if (e.touches.length !== 1) return;
		dragStartY = e.touches[0].clientY;
		dragY = 0;
	}
	function onTouchMove(e: TouchEvent) {
		if (dragStartY === null) return;
		dragY = Math.max(0, e.touches[0].clientY - dragStartY);
	}
	function onTouchEnd() {
		if (dragStartY === null) return;
		const shouldClose = dragY > DISMISS_PX;
		dragStartY = null;
		if (shouldClose) onclose();
		else dragY = 0;
	}
	function onTouchCancel() {
		dragStartY = null;
		dragY = 0;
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
	class={[
		'fixed inset-0 z-50 flex flex-col bg-black/95 text-white',
		dragStartY === null && 'transition-transform duration-200 ease-out'
	]}
	style="transform: translateY({dragY}px)"
	role="dialog"
	aria-modal="true"
	ontouchstart={onTouchStart}
	ontouchmove={onTouchMove}
	ontouchend={onTouchEnd}
	ontouchcancel={onTouchCancel}
>
	<!-- Per-slide progress bars (current author's run) -->
	<div class="flex gap-1 px-3 pt-3">
		{#each slides as slide, i (slide.id)}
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
		<span class="truncate text-sm font-medium">{group?.title ?? ''}</span>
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
			<img
				bind:this={imgEl}
				src={current.mediaUrl}
				alt=""
				class="h-full w-full object-contain"
				onload={() => (imgLoaded = true)}
				onerror={() => (imgLoaded = true)}
			/>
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
