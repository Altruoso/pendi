<script lang="ts">
	// The focus timer, as a VIEW. Every piece of state it draws lives in
	// `focusState` (a server-held row, cached), so this component owns nothing
	// but the two idle pickers and whether its own sheet is open.
	//
	// That is what makes the timer survive: closing the sheet or navigating away
	// keep the same run, because neither is where the run is kept. The countdown
	// is derived from the row on every tick rather than decremented here, so a
	// sleeping laptop wakes up correct.
	//
	// Reloading the tab and picking up a different device keep it too, but only
	// where the row is on a server. A standalone profile (byok / on-device) holds
	// the session in memory, so it lasts as long as the page does and has no
	// other device to travel to — the store's header states that trade honestly,
	// and this component draws whichever of the two it is given without caring.
	//
	// Recording is the server's job now — `stop('finish')` returns what it wrote
	// down, which is why there is no `recordFocus` call left in this file.
	import { toast } from 'svelte-sonner';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import * as Select from '@pendi/ui/select';
	import { Button } from '@pendi/ui/button';
	import { Progress } from '@pendi/ui/progress';
	import { Play, Pause, RotateCcw, Check, Timer as TimerIcon } from '@lucide/svelte';
	import { focusState } from '$lib/focus-state.svelte.js';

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

	// The only local state: what a NEW run would be. Once one is running its
	// lengths come from the row, so every surface agrees on them.
	let workMin = $state('25');
	let breakMin = $state('5');

	const running = $derived(focusState.active);
	const phase = $derived(focusState.phase);

	async function startOrResume() {
		if (phase === 'paused' && running) await focusState.resume();
		else await focusState.start(Number(workMin), Number(breakMin), todoId);
	}

	/** Reset ABANDONS the run: nothing is recorded, exactly as before. Done is
	 *  the explicit way to keep it. */
	async function reset() {
		await focusState.stop('abandon');
	}

	async function finish() {
		// Close FIRST: `stop` clears the session the moment it is called, so a
		// sheet still open would sit on the idle pickers for the whole round trip
		// — a flash of "start a timer" as a reward for finishing one.
		open = false;
		const { recorded } = await focusState.stop('finish');
		if (!recorded) return;
		const n = recorded.completedIntervals;
		toast.success(`${n} focus interval${n > 1 ? 's' : ''} in the bank.`);
		onrecorded?.();
	}
</script>

<ResponsiveModal
	bind:open
	title="Focus timer"
	description={title ? `Working on: ${title}` : 'Pick a rhythm and drop in.'}
	class="sm:max-w-sm"
>
	<div class="space-y-5">
		{#if !running}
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
				<p class="font-display text-5xl font-semibold tabular-nums">{focusState.mmss}</p>
				<Progress value={focusState.pct} class="h-1.5" />
				{#if focusState.completedIntervals > 0}
					<p class="text-xs text-muted-foreground">
						{focusState.completedIntervals} interval{focusState.completedIntervals > 1 ? 's' : ''} done
					</p>
				{/if}
				{#if focusState.stale}
					<!-- An offer to tidy up, never an alarm: Pendi doesn't end what it
					     doesn't own, so the buttons below stay exactly as they were. -->
					<p class="text-xs text-muted-foreground">
						This one's been going a long while — still at it?
					</p>
				{/if}
			</div>
		{/if}

		<div class="flex justify-center gap-2">
			{#if !running || phase === 'paused'}
				<!-- Disabled until the server's answer lands, so a press during
				     hydration can't start a second timer over a running one. -->
				<Button class="gap-1.5" onclick={startOrResume} disabled={focusState.loading}>
					<Play class="size-4" /> Start
				</Button>
			{:else}
				<Button variant="outline" class="gap-1.5" onclick={() => focusState.pause()}>
					<Pause class="size-4" /> Pause
				</Button>
			{/if}
			{#if running}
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
     the timer on tap. It now follows the RUN rather than the page: wherever
     this component is mounted, it draws whatever session the store holds —
     which, on a server-backed profile, is one a reload or another tab finds
     still going. -->
{#if !open && running}
	<button
		type="button"
		class="fixed left-1/2 z-40 flex min-h-11 -translate-x-1/2 items-center gap-2 rounded-full border bg-background/95 px-4 py-2 shadow-lg backdrop-blur transition-colors hover:bg-muted"
		style="bottom: max(calc(var(--sysnav-inset-bottom, 0px) + 0.5rem), calc(var(--safe-area-inset-bottom, env(safe-area-inset-bottom)) + 1rem))"
		aria-label="Open the focus timer, {focusState.mmss} remaining"
		onclick={() => (open = true)}
	>
		<TimerIcon class="size-4 text-primary" />
		<span class="font-display text-sm font-semibold tabular-nums">{focusState.mmss}</span>
		{#if phase === 'break'}
			<span class="text-xs text-muted-foreground">break</span>
		{:else if phase === 'paused'}
			<span class="text-xs text-muted-foreground">paused</span>
		{/if}
	</button>
{/if}
