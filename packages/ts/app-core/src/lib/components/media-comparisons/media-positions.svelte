<script lang="ts">
	// "How far has everyone got" — everyone in the comparison, with a face, a
	// name, and where they are in the story.
	//
	// This is the surface `docs/WATCHING-TOGETHER.md` was mostly written about,
	// and it keeps three rules it does NOT get to decide for itself. All three
	// are decided in `media-comparison-view.ts`, which this file renders and does
	// not second-guess:
	//
	//  - **Nobody is ahead or behind.** Rows are `memberRows`' order, which is
	//    the server's member order, and that array is `readonly` so this file
	//    could not sort it if it wanted to. There is no place number, no "first
	//    to finish", no ahead-by-N, and nothing at all is paid out for finishing
	//    — a completed state about another member is not even representable here,
	//    because the view model strips it.
	//  - **A position past the viewer's own is revealed on ask.** The covered
	//    rows carry no numbers, so this template CANNOT print one at rest, in a
	//    tooltip, or into an aria-label. Asking rebuilds the rows with that
	//    member added to `revealed`, which is the ask in code.
	//  - **Absence is absence.** A watcher is watching along, a pending invitee
	//    is not in yet, a dangling binding is not on their playlist yet, and a
	//    bound participant the per-viewer payload did not carry gets no words at
	//    all. Never a zero, and never a shortfall.
	import { SvelteSet } from 'svelte/reactivity';
	import type { MediaComparison } from '@pendi/types';
	import { Button } from '@pendi/ui/button';
	import { EyeOff } from '@lucide/svelte';
	import { mediaComparisons } from '$lib/media-comparisons.svelte.js';
	import {
		absentReason,
		firstName,
		lastWatchedLabel,
		memberRows,
		positionAria,
		positionLine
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
		/** Draw at most this many rows, with a quiet line saying how many are not
		 *  drawn. For the compact card; the full view shows everybody. */
		limit?: number;
		/** The day each person last marked something. The full view only — a card
		 *  is a glance, and a column of dates on one is noise. Never relative, and
		 *  never counted: see `lastWatchedLabel`. */
		showLastWatched?: boolean;
		/** Rendered at the end of the VIEWER's own row. Nobody else's row carries
		 *  a control. */
		mineAction?: import('svelte').Snippet;
	} = $props();

	const res = $derived(mediaComparisons.progress(comparison.id));

	/**
	 * The people the viewer has asked to see, for this mounting of this surface.
	 *
	 * Deliberately NOT persisted and not lifted into the store. A reveal is a
	 * thing somebody chose to look at once, in a moment; remembering it across
	 * sessions would quietly turn a courtesy into a setting they never opened,
	 * and the next time they came back further behind, the lid they had earned
	 * would already be off.
	 */
	const revealed = new SvelteSet<string>();

	const rows = $derived(memberRows(comparison, res?.progress, currentUserId, revealed));
	const shown = $derived(limit === undefined ? rows : rows.slice(0, limit));
	const hidden = $derived(rows.length - shown.length);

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
						{:else if p === undefined || res === undefined}
							<!-- Bound, accepted, and the response carried nothing for them.
							     Anything said here would be a claim about numbers nobody sent. -->
							&nbsp;
						{:else if p.covered}
							<!-- The whole spoiler courtesy, as one control. The number is not
							     in this component's hands: the covered position carries none,
							     so there is nothing here to leak into the label, the title
							     attribute or the DOM. Tapping adds this person to `revealed`
							     and the rows are rebuilt WITH their numbers — the ask.
							     "Past your spot" is deliberately spoiler vocabulary and not
							     racing vocabulary: it says why the number is covered, not that
							     somebody is winning. -->
							<Button
								variant="ghost"
								size="sm"
								class="-my-1 h-8 gap-1.5 px-2 text-xs font-normal text-muted-foreground"
								aria-label={positionAria(name, row, comparison.mediaKind)}
								onclick={() => revealed.add(row.member.user.id)}
							>
								<EyeOff class="size-3.5" /> Past your spot
							</Button>
						{:else}
							<span
								class="truncate text-xs tabular-nums text-muted-foreground"
								aria-label={positionAria(name, row, comparison.mediaKind)}
							>
								{positionLine(p, comparison.mediaKind)}
							</span>
						{/if}
					</span>
				</div>
				{#if showLastWatched && p?.lastWatchedDay}
					<!-- A date, never "12 days ago". Nothing built on this field may count
					     the days since, chase, or turn "when did you last watch" into
					     something to fall behind on — it is here so two people can see
					     whether they are both still going. It survives the cover above
					     because it is not a position and cannot spoil one. -->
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
</div>
