<script lang="ts">
	// "How far has everyone got" — everyone in the comparison, with a face, a name,
	// and where they are in the story. The three rules it renders are decided in
	// `media-comparison-view.ts` and argued in docs/WATCHING-TOGETHER.md: nobody is
	// ahead or behind (rows are the server's order, and `readonly` so this file
	// could not sort them); a position past the viewer's own is revealed only on
	// ask, and a covered row carries no numbers, so nothing here can leak one into
	// a label or a title attribute; absence is absence, never a zero.
	import { onMount } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import type { MediaComparison } from '@pendi/types';
	import { Button } from '@pendi/ui/button';
	import { Eye, EyeOff } from '@lucide/svelte';
	import { mediaComparisons } from '$lib/media-comparisons.svelte.js';
	import { media } from '$lib/media-store.svelte.js';
	import {
		absentReason,
		coverLabel,
		coverReason,
		coveredIds,
		firstName,
		lastWatchedLabel,
		memberRows,
		positionAria,
		playlistGate,
		positionLine,
		progressPlacesViewer,
		viewerCopyOf
	} from '$lib/media-comparison-view.js';
	import AvatarChip from '$lib/components/circles/avatar-chip.svelte';

	let {
		comparison,
		currentUserId,
		limit,
		showLastWatched = false,
		mineAction
	}: {
		comparison: MediaComparison;
		currentUserId: string;
		limit?: number;
		/** The day each person last marked something — never relative and never
		 *  counted, see `lastWatchedLabel`. */
		showLastWatched?: boolean;
		mineAction?: import('svelte').Snippet;
	} = $props();

	onMount(() => void media.load());

	const res = $derived(mediaComparisons.progress(comparison.id));

	/** Who the viewer has asked to see, for this mounting only. Deliberately not
	 *  persisted: remembering a reveal across sessions turns a courtesy into a
	 *  setting nobody opened, with the lid already off next time they come back. */
	const revealed = new SvelteSet<string>();

	/** The viewer's own playlist row, handed to the gate as their point. It is what
	 *  protects a WATCHER, who is never in `progress` — they bound nothing — and may
	 *  still be three episodes in: without it the gate has no where-you-are for them
	 *  and would fail OPEN on the one reader with no other defence. */
	const viewerCopy = $derived(
		viewerCopyOf(
			media.tracked.find(
				(t) => t.provider === comparison.provider && t.externalId === comparison.externalId
			)
		)
	);

	/** The playlist only matters when the COMPARISON cannot place the viewer itself
	 *  — a watcher, or a participant this per-viewer payload did not carry. For
	 *  everybody else the server has already said where they are, so an outage on
	 *  an unrelated request must not blank a surface that had all it needed. */
	const needsPlaylist = $derived(!progressPlacesViewer(res?.progress, currentUserId));
	const gate = $derived(playlistGate(needsPlaylist, media));

	/** WHICH read could not answer. The positions read is checked FIRST because its
	 *  failure is what makes the other question unanswerable: `needsPlaylist` is
	 *  true whenever `progress` does not carry the viewer, which an unloaded `res`
	 *  satisfies too, so classifying on the playlist alone blames the playlist for
	 *  a comparison read that failed. */
	const trouble = $derived<'positions' | 'playlist' | undefined>(
		res === undefined && mediaComparisons.progressSettled(comparison.id)
			? 'positions'
			: gate === 'failed'
				? 'playlist'
				: undefined
	);

	let retrying = $state(false);

	/** BOTH reads, whichever is named: a person pressing this is asking for the
	 *  surface to work, not for one of two requests they cannot see. */
	async function retry() {
		if (retrying) return;
		retrying = true;
		try {
			await Promise.all([mediaComparisons.retryProgress(comparison.id), media.load(true)]);
		} finally {
			retrying = false;
		}
	}

	const rows = $derived(
		memberRows(comparison, res?.progress, currentUserId, { revealed, viewerCopy })
	);
	const shown = $derived(limit === undefined ? rows : rows.slice(0, limit));
	const hidden = $derived(rows.length - shown.length);

	/** The one-tap reveal is offered ONLY to a reader whose own point is unknown:
	 *  every row there is covered on an assumption rather than a measurement, so one
	 *  deliberate tap out is fair. Where the gate CAN place somebody, per-row is the
	 *  courtesy and a "show me everything" beside it is the lid with an extra step. */
	const reason = $derived(coverReason(rows));
	const covered = $derived(coveredIds(rows));

	const nameOf = (id: string, name: string) => (id === currentUserId ? 'You' : firstName(name));
</script>

<div class="space-y-2.5">
	{#each shown as row (row.member.user.id)}
		{@const name = nameOf(row.member.user.id, row.member.user.name)}
		{@const absent = absentReason(row)}
		{@const p = row.position}
		<div class="flex items-center gap-2.5">
			<AvatarChip user={row.member.user} class="size-8 shrink-0" />
			<div class="min-w-0 flex-1">
				<div class="flex items-baseline gap-2">
					<span class="min-w-0 truncate text-sm font-medium">{name}</span>
					<span class="min-w-0 flex-1 text-right">
						{#if absent}
							<span class="truncate text-xs text-muted-foreground">{absent}</span>
						{:else if p === undefined || res === undefined || gate !== 'ready'}
							<!-- Bound, accepted, and the response carried nothing for them.
							     Anything said here would be a claim about numbers nobody sent. -->
							&nbsp;
						{:else if p.covered}
							<!-- The whole spoiler courtesy, as one control: tapping adds this
							     person to `revealed` and the rows are rebuilt WITH their numbers.
							     `coverLabel`'s two words are spoiler vocabulary, never racing
							     vocabulary — they say why a number is covered, not that somebody
							     is winning. -->
							<Button
								variant="ghost"
								size="sm"
								class="-my-1 h-8 gap-1.5 px-2 text-xs font-normal text-muted-foreground"
								aria-label={positionAria(name, row, comparison.mediaKind)}
								onclick={() => revealed.add(row.member.user.id)}
							>
								<EyeOff class="size-3.5" />
								{coverLabel(p.reason)}
							</Button>
						{:else}
							<!-- The visible reading is hidden from AT and the full sentence given
							     to it instead, because an `aria-label` on a bare <span> is
							     DISCARDED: a span maps to the `generic` role, which is prohibited
							     from accepting an accessible name. -->
							<span class="truncate text-xs tabular-nums text-muted-foreground" aria-hidden="true">
								{positionLine(p, comparison.mediaKind)}
							</span>
							<span class="sr-only">{positionAria(name, row, comparison.mediaKind)}</span>
						{/if}
					</span>
				</div>
				{#if showLastWatched && p?.lastWatchedDay}
					<!-- A date, never "12 days ago": nothing built on this field may count the
					     days since or turn "when did you last watch" into something to fall
					     behind on. It survives the cover above because it is not a position
					     and cannot spoil one. -->
					<p class="mt-0.5 text-[0.6875rem] leading-tight text-muted-foreground">
						Last watched {lastWatchedLabel(p.lastWatchedDay)}
					</p>
				{/if}
			</div>
			{#if row.isViewer && mineAction}
				<div class="shrink-0">{@render mineAction()}</div>
			{/if}
		</div>
	{/each}
	{#if hidden > 0}
		<p class="text-xs text-muted-foreground">
			{hidden} more {hidden === 1 ? 'person' : 'people'} in this one.
		</p>
	{/if}
	{#if gate === 'ready' && reason === 'unplaced' && covered.length > 1}
		<Button
			variant="ghost"
			size="sm"
			class="-ml-2 h-8 gap-1.5 px-2 text-xs font-normal text-muted-foreground"
			onclick={() => {
				for (const id of covered) revealed.add(id);
			}}
		>
			<!-- "how far … has got" is this feature's one phrasing for the one concept
			     — the consent line, the card's offer and `positionAria` all use it. -->
			<Eye class="size-3.5" /> Show how far everyone has got
		</Button>
	{/if}
	{#if trouble}
		<!-- The blank explained, naming the read that actually failed: blaming the
		     wrong one is worse than saying nothing. Calm, not an alarm. -->
		<div class="flex flex-wrap items-center gap-x-2 gap-y-1">
			<p class="text-xs text-muted-foreground">
				{trouble === 'positions'
					? "Couldn't load how far everyone has got."
					: "Your playlist didn't load, so nobody's place is shown yet."}
			</p>
			<Button
				variant="ghost"
				size="sm"
				class="h-8 px-2 text-xs font-normal"
				disabled={retrying}
				onclick={retry}
			>
				{retrying ? 'Checking…' : 'Try again'}
			</Button>
		</div>
	{/if}
</div>
