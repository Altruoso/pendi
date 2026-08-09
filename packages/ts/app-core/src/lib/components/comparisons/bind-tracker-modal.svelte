<script lang="ts">
	// Choosing which of your trackers counts in a comparison — the same act at
	// both of its moments, so it is one surface: accepting an offer (which is
	// only complete once you have picked a series) and swapping later.
	// A ResponsiveModal, never a bare Dialog: this is an input surface.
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

	// Re-seed each time it opens so a rebind starts from what is bound today and
	// an abandoned edit never leaks into the next opening. `untrack` keeps a live
	// refetch of the bound tracker from resetting a choice mid-edit: only OPENING
	// re-seeds this.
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
