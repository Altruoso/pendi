<script lang="ts" module>
	// Module-level, so only one voice note plays at a time across the whole thread.
	let stopOther: (() => void) | null = null;
</script>

<script lang="ts">
	import { onDestroy } from 'svelte';
	import { Play, Pause } from '@lucide/svelte';
	import type { MessageMedia } from '@pendi/types';
	import { cn } from '@pendi/ui/utils';
	import WaveformBars from './waveform-bars.svelte';
	import { formatVoiceDuration, DEFAULT_WAVE } from './format.js';

	let { media, class: className }: { media: MessageMedia; class?: string } = $props();

	let audio = $state<HTMLAudioElement | null>(null);
	let playing = $state(false);
	let currentMs = $state(0);
	let rate = $state(1);
	let interacted = $state(false); // played or seeked at least once
	let metaMs = $state(0); // finite duration learned from the element, if any
	let pendingSeekT: number | null = null; // latest drag target awaiting a seekable timeline

	// `durationMs` is authoritative, because a Chrome-recorded WebM reports Infinity.
	// The element's metadata is the fallback for an uploaded file that carries none.
	const totalMs = $derived(media.durationMs ?? metaMs);
	const bars = $derived(media.waveform?.length ? media.waveform : DEFAULT_WAVE);
	const progress = $derived(totalMs > 0 ? Math.min(1, currentMs / totalMs) : 0);
	const shownMs = $derived(interacted || playing ? currentMs : totalMs);
	const seekValueText = $derived(
		`${formatVoiceDuration(currentMs)} of ${formatVoiceDuration(totalMs)}`
	);

	function pauseSelf() {
		audio?.pause();
	}

	function toggle() {
		if (!audio) return;
		if (playing) {
			audio.pause();
			return;
		}
		interacted = true;
		if (stopOther && stopOther !== pauseSelf) stopOther();
		stopOther = pauseSelf;
		audio.playbackRate = rate;
		void audio.play().catch(() => {});
	}

	function cycleRate() {
		rate = rate === 1 ? 1.5 : rate === 1.5 ? 2 : 1;
		if (audio) audio.playbackRate = rate;
	}

	function seek(fraction: number) {
		if (!audio || totalMs <= 0) return;
		interacted = true;
		const t = (fraction * totalMs) / 1000;
		if (isFinite(audio.duration)) {
			audio.currentTime = t;
			currentMs = t * 1000;
			return;
		}
		// A Chrome-recorded WebM reports `duration=Infinity` and is not seekable until
		// coerced. Remember the latest target and poke the timeline ONCE — the single
		// `durationchange` handler applies it, so a drag cannot stack listeners.
		pendingSeekT = t;
		currentMs = t * 1000; // reflect the intent immediately in the UI
		try {
			audio.currentTime = 1e101;
		} catch {
			pendingSeekT = null;
		}
	}

	function onDurationChange() {
		if (!audio || !isFinite(audio.duration)) return;
		metaMs = audio.duration * 1000;
		if (pendingSeekT != null) {
			const t = pendingSeekT;
			pendingSeekT = null;
			try {
				audio.currentTime = t;
				currentMs = t * 1000;
			} catch {
				/* still not seekable — leave playback as-is */
			}
		}
	}
	function onLoadedMetadata() {
		if (audio && isFinite(audio.duration)) metaMs = audio.duration * 1000;
	}
	function onTimeUpdate() {
		if (!audio) return;
		// Ignore the 1e101 seek-priming spike from above, before the timeline resolves.
		if (audio.currentTime > 1e6) return;
		currentMs = audio.currentTime * 1000;
	}
	function onEnded() {
		playing = false;
		interacted = false;
		currentMs = 0;
		if (audio) audio.currentTime = 0;
		if (stopOther === pauseSelf) stopOther = null;
	}

	onDestroy(() => {
		if (stopOther === pauseSelf) stopOther = null;
		audio?.pause();
	});

	const aria = $derived(
		`Voice message, ${formatVoiceDuration(totalMs)}${playing ? ', playing' : ''}`
	);
</script>

<div
	class={cn(
		'flex w-60 max-w-full items-center gap-2.5 rounded-lg bg-background/50 px-2.5 py-2',
		className
	)}
>
	<audio
		bind:this={audio}
		src={media.url}
		preload="metadata"
		onplay={() => (playing = true)}
		onpause={() => (playing = false)}
		onloadedmetadata={onLoadedMetadata}
		ondurationchange={onDurationChange}
		ontimeupdate={onTimeUpdate}
		onended={onEnded}
	></audio>

	<button
		type="button"
		onclick={toggle}
		aria-label={playing ? 'Pause voice message' : aria}
		class="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-transform active:scale-95"
	>
		{#if playing}
			<Pause class="size-4" />
		{:else}
			<Play class="size-4 translate-x-[1px]" />
		{/if}
	</button>

	<div class="flex min-w-0 flex-1 flex-col gap-1">
		<WaveformBars
			{bars}
			{progress}
			seekable
			onseek={seek}
			label="Seek voice message"
			valueText={seekValueText}
		/>
		<div
			class="flex items-center justify-between gap-2 text-[11px] tabular-nums text-muted-foreground"
		>
			<span>{formatVoiceDuration(shownMs)}</span>
			<button
				type="button"
				onclick={cycleRate}
				aria-label={`Playback speed ${rate}×`}
				class={cn(
					'rounded-full px-1.5 py-0.5 text-[10px] font-medium transition-colors',
					rate === 1 ? 'text-muted-foreground hover:bg-muted' : 'bg-primary/15 text-primary'
				)}
			>
				{rate}×
			</button>
		</div>
	</div>
</div>
