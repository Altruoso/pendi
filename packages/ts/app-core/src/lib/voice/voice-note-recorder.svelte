<script lang="ts">
	import { onDestroy } from 'svelte';
	import { Trash2, Square, ArrowUp, Play, Pause, Mic } from '@lucide/svelte';
	import { Button } from '@pendi/ui/button';
	import { cn } from '@pendi/ui/utils';
	import WaveformBars from './waveform-bars.svelte';
	import { formatVoiceDuration } from './format.js';
	import type { VoiceRecorder, Recording } from './voice-recorder.svelte.js';

	let {
		recorder,
		oncancel,
		onconfirm
	}: {
		recorder: VoiceRecorder;
		oncancel: () => void;
		onconfirm: (rec: Recording) => void;
	} = $props();

	const reduceMotion =
		typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

	const LIVE_BARS = 48;
	// Left-pad the rolling window so the row holds a stable width as it fills.
	const liveBars = $derived.by(() => {
		const b = recorder.bars;
		if (b.length >= LIVE_BARS) return b;
		return [...new Array(LIVE_BARS - b.length).fill(0), ...b];
	});

	// Announced to screen readers on each state change (not the ticking timer).
	const statusText = $derived(
		recorder.state === 'recording'
			? 'Recording'
			: recorder.state === 'stopped'
				? 'Recording ready to send'
				: recorder.state === 'requesting'
					? 'Starting microphone'
					: ''
	);

	// Preview playback of the just-recorded blob.
	let previewAudio = $state<HTMLAudioElement | null>(null);
	let previewPlaying = $state(false);
	let previewMs = $state(0);
	const previewProgress = $derived(
		recorder.result && recorder.result.durationMs > 0
			? Math.min(1, previewMs / recorder.result.durationMs)
			: 0
	);
	function togglePreview() {
		if (!previewAudio) return;
		if (previewPlaying) previewAudio.pause();
		else void previewAudio.play().catch(() => {});
	}

	function cancel() {
		recorder.cancel();
		oncancel();
	}
	async function stop() {
		await recorder.stop();
	}
	function send() {
		if (recorder.result) onconfirm(recorder.result);
	}

	onDestroy(() => previewAudio?.pause());
</script>

<div
	class="flex min-h-11 flex-1 items-center gap-2 rounded-md border bg-background px-2.5 py-1.5"
	role="group"
	aria-label="Voice message"
>
	<span class="sr-only" aria-live="polite">{statusText}</span>
	{#if recorder.state === 'error'}
		<Mic class="size-4 shrink-0 text-muted-foreground" />
		<p class="min-w-0 flex-1 truncate text-xs text-muted-foreground" role="alert">
			{recorder.error}
		</p>
		<Button type="button" variant="ghost" size="sm" class="h-7 text-xs" onclick={cancel}>
			Close
		</Button>
	{:else if recorder.state === 'stopped' && recorder.result}
		<!-- Preview: discard · play · waveform · duration · send. Never auto-sends. -->
		<audio
			bind:this={previewAudio}
			src={recorder.result.url}
			preload="metadata"
			onplay={() => (previewPlaying = true)}
			onpause={() => (previewPlaying = false)}
			ontimeupdate={() => (previewMs = (previewAudio?.currentTime ?? 0) * 1000)}
			onended={() => {
				previewPlaying = false;
				previewMs = 0;
			}}
		></audio>
		<button
			type="button"
			onclick={cancel}
			aria-label="Discard voice message"
			class="flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
		>
			<Trash2 class="size-4" />
		</button>
		<button
			type="button"
			onclick={togglePreview}
			aria-label={previewPlaying ? 'Pause preview' : 'Play preview'}
			class="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary"
		>
			{#if previewPlaying}<Pause class="size-4" />{:else}<Play
					class="size-4 translate-x-[1px]"
				/>{/if}
		</button>
		<WaveformBars
			bars={recorder.result.waveform}
			progress={previewProgress}
			class="min-w-0 flex-1"
		/>
		<span class="shrink-0 text-[11px] tabular-nums text-muted-foreground">
			{formatVoiceDuration(
				previewPlaying || previewMs > 0 ? previewMs : recorder.result.durationMs
			)}
		</span>
		<Button
			type="button"
			size="icon"
			class="size-8 shrink-0"
			onclick={send}
			aria-label="Send voice message"
		>
			<ArrowUp class="size-4" />
		</Button>
	{:else}
		<!-- Recording (or briefly requesting the mic). -->
		<button
			type="button"
			onclick={cancel}
			aria-label="Cancel recording"
			class="flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
		>
			<Trash2 class="size-4" />
		</button>
		<span
			class={cn(
				'size-2 shrink-0 rounded-full bg-primary',
				!reduceMotion && recorder.state === 'recording' && 'animate-pulse'
			)}
			aria-hidden="true"
		></span>
		<span class="shrink-0 text-xs tabular-nums text-muted-foreground" aria-live="off">
			{formatVoiceDuration(recorder.elapsedMs)}
		</span>
		{#if recorder.state === 'requesting'}
			<span class="min-w-0 flex-1 truncate text-xs text-muted-foreground">Starting microphone…</span
			>
		{:else if reduceMotion}
			<!-- Reduced motion: a single calm level bar, no scrolling animation. -->
			<div class="flex h-7 min-w-0 flex-1 items-center">
				<span
					class="h-1.5 rounded-full bg-primary/60 transition-[width] duration-150"
					style:width={`${Math.max(8, recorder.level)}%`}
				></span>
			</div>
		{:else}
			<WaveformBars bars={liveBars} class="min-w-0 flex-1" />
		{/if}
		<Button
			type="button"
			size="icon"
			variant="secondary"
			class="size-8 shrink-0"
			onclick={stop}
			disabled={recorder.state !== 'recording'}
			aria-label="Stop recording"
		>
			<Square class="size-3.5 fill-current" />
		</Button>
	{/if}
</div>
