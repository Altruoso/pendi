<script lang="ts">
	// Choosing which of your trackers counts in a comparison. ONE surface for both
	// of that act's moments — accepting an offer, and swapping later — so the two
	// cannot come to ask differently.
	import { untrack } from 'svelte';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import { Button } from '@pendi/ui/button';
	import TrackerPickList from './tracker-pick-list.svelte';

	let {
		open = $bindable(false),
		title,
		description,
		initialTrackerId,
		confirmLabel = 'Save',
		busy = false,
		onPick
	}: {
		open?: boolean;
		title: string;
		description?: string;
		/** Pre-selects the tracker already bound, for a rebind. */
		initialTrackerId?: string;
		confirmLabel?: string;
		busy?: boolean;
		onPick: (trackerId: string) => void;
	} = $props();

	let picked = $state<string | undefined>(undefined);

	// Re-seeded on OPENING only, so an abandoned edit never leaks into the next
	// opening and `untrack` keeps a live refetch of the bound tracker from
	// resetting a choice mid-edit.
	$effect(() => {
		if (!open) return;
		untrack(() => (picked = initialTrackerId));
	});
</script>

<ResponsiveModal bind:open {title} {description} class="sm:max-w-md">
	<div class="space-y-3">
		<TrackerPickList bind:value={picked} />
		<div class="flex justify-end gap-2">
			<Button variant="ghost" onclick={() => (open = false)} disabled={busy}>Cancel</Button>
			<Button disabled={!picked || busy} onclick={() => picked && onPick(picked)}>
				{busy ? 'Saving…' : confirmLabel}
			</Button>
		</div>
	</div>
</ResponsiveModal>
