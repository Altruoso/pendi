<script lang="ts">
	// Amplitude bars used both for the LIVE recording waveform (bars update each
	// frame, no progress) and the SENT bubble (static peaks + played-progress
	// fill + optional drag-to-seek). Purely presentational: heights are 0–100.
	import { cn } from '@pendi/ui/utils';

	let {
		bars,
		progress,
		seekable = false,
		onseek,
		label = 'Seek',
		valueText,
		class: className
	}: {
		bars: number[];
		/** Played fraction 0–1; bars before it fill `--primary`, after it muted. */
		progress?: number;
		seekable?: boolean;
		onseek?: (fraction: number) => void;
		label?: string;
		/** Spoken position for AT, e.g. "0:12 of 0:30". */
		valueText?: string;
		class?: string;
	} = $props();

	let el = $state<HTMLDivElement | null>(null);
	let dragging = $state(false);

	function fractionFromEvent(e: PointerEvent): number {
		if (!el) return 0;
		const r = el.getBoundingClientRect();
		return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
	}
	function onPointerDown(e: PointerEvent) {
		dragging = true;
		el?.setPointerCapture(e.pointerId);
		onseek?.(fractionFromEvent(e));
	}
	function onPointerMove(e: PointerEvent) {
		if (!dragging) return;
		onseek?.(fractionFromEvent(e));
	}
	function onPointerUp(e: PointerEvent) {
		dragging = false;
		try {
			el?.releasePointerCapture(e.pointerId);
		} catch {
			/* not captured */
		}
	}
	function onKeyDown(e: KeyboardEvent) {
		if (progress === undefined) return;
		const step = e.key === 'ArrowLeft' ? -0.05 : e.key === 'ArrowRight' ? 0.05 : 0;
		if (!step) return;
		e.preventDefault();
		onseek?.(Math.max(0, Math.min(1, progress + step)));
	}

	// A bar is "played" when its center sits before the progress mark.
	const played = (i: number): boolean =>
		progress !== undefined && (i + 0.5) / bars.length <= progress;
</script>

{#snippet barRow()}
	{#each bars as v, i (i)}
		<span
			class={cn(
				// flex-1 + min-w-0 makes the bars share the container width and shrink
				// to fit, so the waveform never overflows the bubble at any bar count.
				'min-w-0 flex-1 rounded-full transition-[height,background-color] duration-100',
				progress === undefined || played(i) ? 'bg-primary' : 'bg-muted-foreground/40'
			)}
			style:height={`${Math.max(8, Math.min(100, v))}%`}
		></span>
	{/each}
{/snippet}

{#if seekable}
	<div
		bind:this={el}
		class={cn(
			'flex h-7 w-full cursor-pointer touch-none items-center gap-px overflow-hidden',
			className
		)}
		role="slider"
		aria-label={label}
		aria-valuemin={0}
		aria-valuemax={100}
		aria-valuenow={progress !== undefined ? Math.round(progress * 100) : 0}
		aria-valuetext={valueText}
		tabindex="0"
		onpointerdown={onPointerDown}
		onpointermove={onPointerMove}
		onpointerup={onPointerUp}
		onkeydown={onKeyDown}
	>
		{@render barRow()}
	</div>
{:else}
	<div
		class={cn('flex h-7 w-full items-center gap-px overflow-hidden', className)}
		role="presentation"
	>
		{@render barRow()}
	</div>
{/if}
