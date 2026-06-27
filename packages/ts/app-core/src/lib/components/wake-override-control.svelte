<script lang="ts">
	import * as Popover from '@pendi/ui/popover';
	import { Input } from '@pendi/ui/input';
	import { Button } from '@pendi/ui/button';
	import { Sunrise } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { setWakeForDay, clearWakeForDay } from '$lib/events.js';

	// A one-off wake time for a single day — the manual counterpart to the chat
	// set_wake_time tool, so the per-date wake (and its bedtime back-plan) is
	// never AI-gated. Writes the special `wake` override; the engine re-anchors
	// that day's energy curve from it.
	let {
		date,
		wakeOverride = undefined,
		standingWake = undefined,
		onChanged
	}: {
		date: string;
		/** The one-off wake already set for this date ("HH:MM"), if any. */
		wakeOverride?: string;
		/** The user's usual wake, shown as the clear-to value. */
		standingWake?: string;
		/** Refetch the plan after a change. */
		onChanged?: () => void;
	} = $props();

	let open = $state(false);
	let value = $state('');
	let busy = $state(false);

	$effect(() => {
		if (open) value = wakeOverride ?? standingWake ?? '07:00';
	});

	async function set() {
		if (!value || busy) return;
		busy = true;
		try {
			await setWakeForDay(date, value);
			open = false;
			onChanged?.();
			toast.success(`Wake set to ${value} for this day.`);
		} catch {
			toast.error("Couldn't set the wake time.");
		} finally {
			busy = false;
		}
	}

	async function clear() {
		if (busy) return;
		busy = true;
		try {
			await clearWakeForDay(date);
			open = false;
			onChanged?.();
			toast.success('Back to your usual wake.');
		} catch {
			toast.error("Couldn't clear it.");
		} finally {
			busy = false;
		}
	}
</script>

<Popover.Root bind:open>
	<Popover.Trigger
		class="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground {wakeOverride
			? 'border-primary/40 text-foreground'
			: ''}"
		title="Set a one-off wake for this day"
	>
		<Sunrise class="size-3.5" />
		{wakeOverride ? `Woke ${wakeOverride}` : 'Set wake'}
	</Popover.Trigger>
	<Popover.Content class="w-64 space-y-2.5">
		<p class="text-xs text-muted-foreground">
			A one-off wake for this day. Pendi re-anchors the day's energy and bedtime from it.
		</p>
		<div class="flex items-center gap-2">
			<Input type="time" class="h-9" bind:value />
			<Button size="sm" disabled={busy || !value} onclick={set}>Set</Button>
		</div>
		{#if wakeOverride}
			<Button variant="ghost" size="sm" class="w-full" disabled={busy} onclick={clear}>
				Clear, use my usual{standingWake ? ` (${standingWake})` : ''}
			</Button>
		{/if}
	</Popover.Content>
</Popover.Root>
