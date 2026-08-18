<script lang="ts">
	// Putting your own copy of the title in — the same act at its three moments,
	// so it is one surface: answering an offer, repairing a binding that came
	// loose, and (for a watcher) putting a copy in for the first time and
	// becoming a participant in the same breath.
	//
	// **It is a confirmation, not a picker, and that is the difference from the
	// tracker comparison's bind.** `tracked_media` is UNIQUE on
	// `(user, provider, externalId)`, so a person has at most one row for a title
	// and there is nothing to choose — the list this mirrors collapses to a yes.
	// What it still owes is the sentence: naming your row shares how far through
	// the title you are, and a form is the first place anybody meets that.
	//
	// A ResponsiveModal, never a bare Dialog: this is an input surface.
	//
	// The one case with nothing to confirm is somebody who does not track the
	// title yet. They need no new door — they add it to their playlist the
	// ordinary way and come back, or they follow along and put nothing in — so
	// this says exactly that and offers both, rather than inventing a track-it
	// flow that would duplicate the Playlist's own.
	import { onMount } from 'svelte';
	import type { MediaComparison } from '@pendi/types';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import { Button } from '@pendi/ui/button';
	import { ExternalLink } from '@lucide/svelte';
	import { media } from '$lib/media-store.svelte.js';
	import { SHARES_ON_BINDING } from '$lib/media-comparison-view.js';

	let {
		open = $bindable(false),
		comparison,
		/** Which moment this is, for the words only — the request is the same. */
		moment,
		busy = false,
		onConfirm,
		onWatchInstead
	}: {
		open?: boolean;
		comparison: MediaComparison;
		moment: 'accept' | 'repair' | 'upgrade';
		busy?: boolean;
		onConfirm: (mediaId: string) => void;
		/** Offered only where following along is still an open door — answering an
		 *  invitation. Somebody already IN cannot become a watcher: quietly
		 *  stopping while carrying on reading changes the arrangement for everyone
		 *  who agreed to it, so the honest exit is to leave. */
		onWatchInstead?: () => void;
	} = $props();

	onMount(() => void media.load());

	/** The viewer's own row for this exact title. The pair is the identity —
	 *  catalog ids collide freely between catalogs — so both halves are matched
	 *  and neither on its own. */
	const mine = $derived(
		media.tracked.find(
			(t) => t.provider === comparison.provider && t.externalId === comparison.externalId
		)
	);

	const title = $derived(
		moment === 'accept'
			? `Watch “${comparison.title}” together`
			: moment === 'upgrade'
				? `Put your copy of “${comparison.title}” in`
				: `Link your copy of “${comparison.title}”`
	);

	const catalogUrl = $derived(comparison.url?.startsWith('https://') ? comparison.url : undefined);
</script>

<ResponsiveModal bind:open {title} class="sm:max-w-md">
	<div class="space-y-3">
		{#if mine}
			<!-- The whole of the disclosure, said before it happens rather than
			     discovered afterwards. It describes what LEAVES the account, not what
			     this client happens to draw: other surfaces read the same payload, so
			     a sentence written to one rendering would go stale in the others. -->
			<p class="text-sm text-muted-foreground">{SHARES_ON_BINDING}</p>
			{#if moment === 'repair'}
				<p class="text-xs text-muted-foreground">
					Your copy came loose when this was taken off your playlist and added back. This points it
					at the one you have now.
				</p>
			{/if}
			<div class="flex flex-wrap justify-end gap-2">
				{#if onWatchInstead}
					<Button variant="ghost" disabled={busy} onclick={onWatchInstead}>
						Just follow along
					</Button>
				{/if}
				<Button variant="ghost" disabled={busy} onclick={() => (open = false)}>Cancel</Button>
				<Button disabled={busy} onclick={() => onConfirm(mine.id)}>
					{busy ? 'One moment…' : moment === 'repair' ? 'Link it' : "I'm in"}
				</Button>
			</div>
		{:else}
			<!-- Not tracking it yet. No new door, and no apology: adding it is the
			     ordinary Playlist act, and following along is a whole way to be in
			     this rather than a consolation.
			     The alternative named here is the one that EXISTS at this moment, and
			     the two are not interchangeable. Following along is a real second door
			     for somebody still answering an invitation, and `onWatchInstead` is
			     the button that opens it — but at `repair` it is undefined, because
			     the server refuses participant→watcher outright (COMPARISONS.md: "The
			     reverse is deliberately not offered"). Naming it there described a
			     button the person could not see, one tap from the page that names the
			     real way out. -->
			<p class="text-sm text-muted-foreground">
				This isn't on your playlist yet. Add it there and come back to put your copy in{onWatchInstead
					? ' — or follow along and put nothing in.'
					: ' — or step out, and nothing of yours is shown.'}
			</p>
			<div class="flex flex-wrap justify-end gap-2">
				{#if catalogUrl}
					<Button variant="outline" class="gap-1.5" href={catalogUrl} target="_blank">
						<ExternalLink class="size-3.5" /> Look it up
					</Button>
				{/if}
				{#if onWatchInstead}
					<Button disabled={busy} onclick={onWatchInstead}>
						{busy ? 'One moment…' : 'Follow along'}
					</Button>
				{:else}
					<Button variant="ghost" onclick={() => (open = false)}>Close</Button>
				{/if}
			</div>
		{/if}
	</div>
</ResponsiveModal>
