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
	//    member added to `revealed`, which is the ask in code. The gate fails
	//    CLOSED, so this file owes it two things it cannot get from the
	//    comparison: the viewer's own playlist row (what places a watcher, who is
	//    never in `progress`) and whether that playlist has ANSWERED — and where
	//    it could not, this file says so rather than leaving a silent blank that
	//    reads exactly like "nobody has watched anything".
	//  - **Absence is absence.** A watcher is following along, a pending invitee
	//    is not in yet, a dangling binding is not on their playlist yet, and a
	//    bound participant the per-viewer payload did not carry gets no words at
	//    all. Never a zero, and never a shortfall.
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

	onMount(() => void media.load());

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

	/**
	 * The viewer's own playlist row, handed to the gate as their point.
	 *
	 * This is what protects a WATCHER, who is never in `progress` — they bound
	 * nothing — and may still be three episodes in. Without it the gate has no
	 * where-you-are for them and would fail OPEN on the one reader with no other
	 * defence.
	 */
	const viewerCopy = $derived(
		viewerCopyOf(
			media.tracked.find(
				(t) => t.provider === comparison.provider && t.externalId === comparison.externalId
			)
		)
	);

	/**
	 * Whether the gate can decide, in one value — `ready`, `waiting` or `failed`.
	 *
	 * The playlist only matters when the COMPARISON cannot place the viewer
	 * itself: a watcher, who is never in `progress`, or a participant this
	 * per-viewer payload did not carry. For everybody else the server has already
	 * said where they are, so an outage on an unrelated request must not blank a
	 * surface that had everything it needed. `playlistGate` holds the whole rule,
	 * and its three states are pinned by a test.
	 */
	const needsPlaylist = $derived(!progressPlacesViewer(res?.progress, currentUserId));
	const gate = $derived(playlistGate(needsPlaylist, media));

	/**
	 * WHICH read could not answer — and it matters, because `needsPlaylist` is
	 * true whenever `progress` does not carry the viewer, which an unloaded
	 * `res` satisfies too. Classifying on the playlist alone therefore blamed the
	 * playlist for a comparison read that failed, and a retry that fixed only the
	 * playlist made the sentence vanish while the column stayed blank — the
	 * silent blank this notice exists to end, one read over.
	 *
	 * The positions read is checked FIRST because it is the one whose failure
	 * makes the other question unanswerable.
	 */
	const trouble = $derived<'positions' | 'playlist' | undefined>(
		res === undefined && mediaComparisons.progressSettled(comparison.id)
			? 'positions'
			: gate === 'failed'
				? 'playlist'
				: undefined
	);

	let retrying = $state(false);

	/** Retry BOTH reads, whichever is named: they are cheap, idempotent, and a
	 *  person pressing this is asking for the surface to work, not for one of two
	 *  requests they cannot see. */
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

	/**
	 * The one-tap reveal, offered ONLY to a reader whose own point is unknown.
	 *
	 * For somebody the gate can place, per-row is the courtesy — they asked about
	 * one person, and a "show me everything" beside it is just the lid with an
	 * extra step. For a reader it cannot place, every row is covered on an
	 * assumption rather than a measurement, so one deliberate tap out is fair
	 * where a tap per person would be friction with nothing behind it.
	 */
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
							<!-- The whole spoiler courtesy, as one control. The number is not
							     in this component's hands: the covered position carries none,
							     so there is nothing here to leak into the label, the title
							     attribute or the DOM. Tapping adds this person to `revealed`
							     and the rows are rebuilt WITH their numbers — the ask.
							     The words come from `coverLabel`, which has two: a reader the
							     gate could place has a spot for something to be past, and one it
							     could not has none. Both are spoiler vocabulary rather than
							     racing vocabulary — they say why a number is covered, never that
							     somebody is winning. -->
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
							<!-- The visible reading is hidden from AT and the full sentence
							     given to it instead. An `aria-label` on a bare <span> is
							     DISCARDED — a span maps to the `generic` role, which is
							     prohibited from accepting an accessible name — so the label was
							     never reaching anybody and a screen-reader user heard the raw
							     "Ep 12 · 6 of 12". WCAG 2.2 AA is PRODUCT.md's floor. -->
							<span class="truncate text-xs tabular-nums text-muted-foreground" aria-hidden="true">
								{positionLine(p, comparison.mediaKind)}
							</span>
							<span class="sr-only">{positionAria(name, row, comparison.mediaKind)}</span>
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
	{#if gate === 'ready' && reason === 'unplaced' && covered.length > 1}
		<!-- Remove-empty chrome: only when the gate is covering on an assumption,
		     and only when there is more than one lid to lift. -->
		<Button
			variant="ghost"
			size="sm"
			class="-ml-2 h-8 gap-1.5 px-2 text-xs font-normal text-muted-foreground"
			onclick={() => {
				for (const id of covered) revealed.add(id);
			}}
		>
			<!-- "how far … has got" is this feature's one phrasing for the one
			     concept — the consent line, the card's offer and `positionAria` all
			     use it — so this control does too, even though it can never appear
			     beside the notice below that also uses it. -->
			<Eye class="size-3.5" /> Show how far everyone has got
		</Button>
	{/if}
	{#if trouble}
		<!-- The blank explained, and a way out of it — naming the read that
		     actually failed, because blaming the wrong one is worse than saying
		     nothing. Calm, not an alarm: nothing here is broken for anybody else in
		     this comparison, and nothing is said about the friend or the title. -->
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
