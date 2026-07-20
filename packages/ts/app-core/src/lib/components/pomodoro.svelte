<script lang="ts">
	import { toast } from 'svelte-sonner';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import * as Select from '@pendi/ui/select';
	import { Button } from '@pendi/ui/button';
	import { Progress } from '@pendi/ui/progress';
	import { Play, Pause, RotateCcw, Check, Timer as TimerIcon } from '@lucide/svelte';
	import { api } from '$lib/api.js';

	let {
		open = $bindable(false),
		todoId,
		title,
		onrecorded
	}: {
		open?: boolean;
		todoId?: string;
		title?: string;
		onrecorded?: () => void;
	} = $props();

	let workMin = $state('25');
	let breakMin = $state('5');
	let phase = $state<'idle' | 'work' | 'break' | 'paused'>('idle');
	let pausedFrom = $state<'work' | 'break'>('work');
	let remaining = $state(0); // seconds
	let intervals = $state(0);
	let startedAt: string | null = null;
	let timer: ReturnType<typeof setInterval> | undefined;

	const phaseTotal = () =>
		(phase === 'break' || (phase === 'paused' && pausedFrom === 'break')
			? Number(breakMin)
			: Number(workMin)) * 60;
	const mmss = $derived(
		`${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}`
	);
	const pct = $derived(phase === 'idle' ? 0 : 100 - (remaining / Math.max(1, phaseTotal())) * 100);

	function tick() {
		if (remaining > 0) {
			remaining -= 1;
			return;
		}
		// Phase finished.
		if (phase === 'work') {
			intervals += 1;
			toast.success(`Interval ${intervals} done — breathe for ${breakMin} min.`);
			phase = 'break';
			remaining = Number(breakMin) * 60;
		} else if (phase === 'break') {
			phase = 'work';
			remaining = Number(workMin) * 60;
		}
	}

	function start() {
		if (phase === 'paused') {
			phase = pausedFrom;
		} else {
			startedAt = startedAt ?? new Date().toISOString();
			phase = 'work';
			remaining = Number(workMin) * 60;
		}
		clearInterval(timer);
		timer = setInterval(tick, 1000);
	}
	function pause() {
		pausedFrom = phase === 'break' ? 'break' : 'work';
		phase = 'paused';
		clearInterval(timer);
	}
	function reset() {
		clearInterval(timer);
		phase = 'idle';
		remaining = 0;
		intervals = 0;
		startedAt = null;
	}
	async function finish() {
		clearInterval(timer);
		const started = startedAt;
		const done = intervals;
		reset();
		open = false;
		if (!started || done === 0) return;
		try {
			await api.recordFocus({
				startedAt: started,
				endedAt: new Date().toISOString(),
				workMin: Number(workMin),
				breakMin: Number(breakMin),
				completedIntervals: done,
				todoId
			});
			toast.success(`${done} focus interval${done > 1 ? 's' : ''} in the bank.`);
			onrecorded?.();
		} catch {
			toast.error("Couldn't save that session.");
		}
	}

	$effect(() => () => clearInterval(timer));
	// Dismissing the sheet mid-run no longer ends the session: the timer keeps
	// ticking behind the floating mini pill below, and Done stays the explicit
	// way to record it (Reset the explicit way to abandon it).
</script>

<ResponsiveModal
	bind:open
	title="Focus timer"
	description={title ? `Working on: ${title}` : 'Pick a rhythm and drop in.'}
	class="sm:max-w-sm"
>
	<div class="space-y-5">
		{#if phase === 'idle'}
			<div class="flex gap-2">
				<div class="flex-1 space-y-1">
					<p class="text-xs text-muted-foreground">Work</p>
					<Select.Root type="single" bind:value={workMin}>
						<Select.Trigger class="w-full">{workMin} min</Select.Trigger>
						<Select.Content>
							{#each ['15', '25', '50', '90'] as m (m)}
								<Select.Item value={m} label={`${m} min`} />
							{/each}
						</Select.Content>
					</Select.Root>
				</div>
				<div class="flex-1 space-y-1">
					<p class="text-xs text-muted-foreground">Break</p>
					<Select.Root type="single" bind:value={breakMin}>
						<Select.Trigger class="w-full">{breakMin} min</Select.Trigger>
						<Select.Content>
							{#each ['5', '10', '15'] as m (m)}
								<Select.Item value={m} label={`${m} min`} />
							{/each}
						</Select.Content>
					</Select.Root>
				</div>
			</div>
		{:else}
			<div class="space-y-3 text-center">
				<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
					{phase === 'break' ? 'Break — step away' : phase === 'paused' ? 'Paused' : 'Deep in it'}
				</p>
				<p class="font-display text-5xl font-semibold tabular-nums">{mmss}</p>
				<Progress value={pct} class="h-1.5" />
				{#if intervals > 0}
					<p class="text-xs text-muted-foreground">
						{intervals} interval{intervals > 1 ? 's' : ''} done
					</p>
				{/if}
			</div>
		{/if}

		<div class="flex justify-center gap-2">
			{#if phase === 'idle' || phase === 'paused'}
				<Button class="gap-1.5" onclick={start}><Play class="size-4" /> Start</Button>
			{:else}
				<Button variant="outline" class="gap-1.5" onclick={pause}>
					<Pause class="size-4" /> Pause
				</Button>
			{/if}
			{#if phase !== 'idle'}
				<Button variant="ghost" class="gap-1.5" onclick={reset}>
					<RotateCcw class="size-4" /> Reset
				</Button>
				<Button variant="outline" class="gap-1.5" onclick={finish}>
					<Check class="size-4" /> Done
				</Button>
			{/if}
		</div>
	</div>
</ResponsiveModal>

<!-- The session survives dismissal: a small floating pill (docked above the nav
     pill and clear of the system bar) keeps the countdown in view and reopens
     the timer on tap. -->
{#if !open && phase !== 'idle'}
	<button
		type="button"
		class="fixed left-1/2 z-40 flex min-h-11 -translate-x-1/2 items-center gap-2 rounded-full border bg-background/95 px-4 py-2 shadow-lg backdrop-blur transition-colors hover:bg-muted"
		style="bottom: max(calc(var(--sysnav-inset-bottom, 0px) + 0.5rem), calc(var(--safe-area-inset-bottom, env(safe-area-inset-bottom)) + 1rem))"
		aria-label="Open the focus timer, {mmss} remaining"
		onclick={() => (open = true)}
	>
		<TimerIcon class="size-4 text-primary" />
		<span class="font-display text-sm font-semibold tabular-nums">{mmss}</span>
		{#if phase === 'break'}
			<span class="text-xs text-muted-foreground">break</span>
		{:else if phase === 'paused'}
			<span class="text-xs text-muted-foreground">paused</span>
		{/if}
	</button>
{/if}
