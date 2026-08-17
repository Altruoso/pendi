<script lang="ts">
	// One title being watched together, compact: the shared art and name, and in
	// a few rows where everyone has got to. It lives on the pages where the
	// relationship already lives — a friend's page, a circle's page — so a
	// comparison is found where you would look for it rather than in a list of
	// its own.
	//
	// Two states, exactly as the tracker comparison's card has. An offer waiting
	// on you carries its own buttons and no link at all; once you are in, the
	// HEADER is the link and the body is not, because the body holds controls
	// (the reveal on a covered row, a watcher's offer to put their copy in) and
	// an anchor wrapped around a button is broken for the pointer and the
	// keyboard alike.
	//
	// Nothing is fetched while an offer is unanswered. Reading how far other
	// people have got is what a comparison IS, and it is accepted before it is
	// read — asking for it first would hand out the feature to somebody who has
	// not agreed to be in it.
	import { toast } from 'svelte-sonner';
	import type { MediaComparison } from '@pendi/types';
	import { Button } from '@pendi/ui/button';
	import { Plus, Tv } from '@lucide/svelte';
	import { isGone } from '$lib/api-errors.js';
	import { errorMessage } from '$lib/error-message.js';
	import { mediaComparisons } from '$lib/media-comparisons.svelte.js';
	import {
		invitedAs,
		isPendingFor,
		isWatchingOnly,
		needsTheirCopy,
		notInYet,
		firstName,
		NOT_HERE_ANY_MORE
	} from '$lib/media-comparison-view.js';
	import { media } from '$lib/media-store.svelte.js';
	import AvatarChip from '$lib/components/circles/avatar-chip.svelte';
	import BindMediaModal from './bind-media-modal.svelte';
	import MediaPositions from './media-positions.svelte';

	let { comparison, currentUserId }: { comparison: MediaComparison; currentUserId: string } =
		$props();

	/** How many people the compact list draws before it stops and says how many
	 *  more are inside. A card is a glance; the full view is the list. */
	const ROWS = 4;

	const pending = $derived(isPendingFor(comparison, currentUserId));
	// `!hasBound` alone would be true for a WATCHER forever — they bound nothing
	// because there was never anything for them to bind — and would sit an
	// "add this" prompt in front of somebody who asked for none.
	// NOT joined with `pending` into one "needs me" any more: one of them is not
	// in yet and the other is already in with a broken pointer, and folding them
	// together is what cost a dangling member the positions and the way through
	// to the full view.
	const dangling = $derived(needsTheirCopy(comparison, currentUserId));
	/** In, and following along without showing any of their own — the one state
	 *  putting a copy in is an upgrade from. */
	const watchingOnly = $derived(isWatchingOnly(comparison, currentUserId));
	/** What the pending offer actually offered. Read before the surface renders,
	 *  because a watcher's answer names nothing at all. */
	const asWatcher = $derived(pending && invitedAs(comparison, currentUserId) === 'watcher');
	const waiting = $derived(notInYet(comparison).filter((m) => m.user.id !== currentUserId));

	/** The shared snapshot, falling back to whatever the viewer's own row shows —
	 *  `imageUrl: null` on the comparison means it has no art of its own, and the
	 *  viewer's own cover is the right answer then. */
	const ownRow = $derived(
		media.tracked.find(
			(t) => t.provider === comparison.provider && t.externalId === comparison.externalId
		)
	);
	const cover = $derived(comparison.imageUrl ?? ownRow?.imageUrl);

	let bindOpen = $state(false);
	let busy = $state(false);

	async function confirmBind(mediaId: string) {
		const wasWatching = watchingOnly;
		busy = true;
		try {
			if (pending) {
				await mediaComparisons.accept(comparison.id, { mediaId });
				toast.success("You're in 🧡");
			} else {
				await mediaComparisons.bind(comparison.id, { mediaId });
				toast.success(wasWatching ? "You're watching this alongside them now 🧡" : 'Linked.');
			}
			bindOpen = false;
		} catch (e) {
			toast.error(isGone(e) ? NOT_HERE_ANY_MORE : errorMessage(e, "Couldn't save that just now."));
		} finally {
			busy = false;
		}
	}

	/** Accepting an invitation to follow along. No copy of the title, because
	 *  there is nothing of yours in this one — the yes is the whole of it. */
	async function followAlong() {
		busy = true;
		try {
			await mediaComparisons.accept(comparison.id, {});
			toast.success("You're following along 🧡");
			bindOpen = false;
		} catch (e) {
			toast.error(isGone(e) ? NOT_HERE_ANY_MORE : errorMessage(e, "Couldn't respond just now."));
		} finally {
			busy = false;
		}
	}

	async function decline() {
		try {
			await mediaComparisons.decline(comparison.id);
		} catch (e) {
			toast.error(isGone(e) ? NOT_HERE_ANY_MORE : errorMessage(e, "Couldn't respond just now."));
		}
	}
</script>

{#snippet head()}
	<div class="flex min-w-0 flex-1 items-center gap-2.5">
		{#if cover}
			<img src={cover} alt="" class="h-11 w-8 shrink-0 rounded-md object-cover" loading="lazy" />
		{:else}
			<span class="flex h-11 w-8 shrink-0 items-center justify-center rounded-md bg-muted">
				<Tv class="size-4 text-muted-foreground" />
			</span>
		{/if}
		<span class="min-w-0 flex-1">
			<span class="block truncate text-sm font-medium">{comparison.title}</span>
			<span class="block truncate text-xs text-muted-foreground">Watching together</span>
		</span>
		<span class="flex shrink-0 -space-x-1.5">
			{#each comparison.members.filter((m) => m.status === 'accepted').slice(0, 4) as m (m.user.id)}
				<AvatarChip user={m.user} class="size-6 ring-2 ring-card" />
			{/each}
		</span>
	</div>
{/snippet}

<!-- Links to the dynamic /social/watch/[comparisonId] route — this route-less
     package can't type-resolve route params, so opt out of the resolve() rule. -->
<!-- eslint-disable svelte/no-navigation-without-resolve -->
<div class="space-y-2.5 rounded-xl border p-3">
	<!-- **PENDING replaces the card; a DANGLING binding adds a line to it.** An
	     unanswered offer has no business showing anybody's progress. A member
	     whose copy came loose is already in, and hiding the positions and the link
	     to the full view from them took away everything the comparison is over a
	     broken pointer. Same split as the full view's, for the same reason. -->
	{#if pending}
		{@render head()}
		<p class="text-xs text-muted-foreground">
			{#if asWatcher}
				<!-- One-way, and said plainly: following along is agreeing to receive
				     how far somebody has got, so the offer names what they get and what
				     they give. Nothing here reads as a lesser way to be in it — and the
				     last clause is the mirror of the door a PARTICIPANT invitee already
				     gets ("Just follow along" in the bind modal). The upgrade is theirs
				     to make, so the offer has to say the arrangement is not final; a
				     watcher who never takes it is in this exactly as much as anybody. -->
				An invitation to follow along. You'd see how far they've got and show none of your own — and you
				can put your own copy in whenever you like.
			{:else}
				<!-- Deliberately names nobody. The only field that looks like an author
				     is `owner`, the historical CREATOR, which happily names somebody who
				     has since left. This card also already sits on the friend's or
				     circle's page, which says who it is with better than a name would. -->
				An invitation to watch this one side by side.
			{/if}
		</p>
		<div class="flex flex-wrap gap-2">
			{#if asWatcher}
				<Button size="sm" disabled={busy} onclick={followAlong}>
					{busy ? 'One moment…' : 'Follow along'}
				</Button>
			{:else}
				<Button size="sm" onclick={() => (bindOpen = true)}>I'm watching this too</Button>
			{/if}
			<Button size="sm" variant="ghost" onclick={decline}>Not now</Button>
		</div>
	{:else}
		<a
			href={`/social/watch/${comparison.id}`}
			class="-m-1 flex min-h-9 items-center rounded-lg p-1 transition-colors hover:bg-muted/40"
		>
			{@render head()}
		</a>
		{#if dangling}
			<!-- The repair, alongside the comparison rather than instead of it, and
			     the cause stated only where it is known: a binding dangles when the
			     copy it pointed at stopped existing, and untracking the title is the
			     whole of that. So the sentence turns on whether there is a row to
			     point at — the shape `bind-media-modal.svelte` already uses — because
			     "link the one on your playlist" is an instruction somebody with
			     nothing on their playlist cannot follow. -->
			<div class="flex flex-wrap items-center gap-x-2 gap-y-1">
				<p class="text-xs text-muted-foreground">
					{ownRow ? 'Your copy came loose.' : 'Your copy came loose when this left your playlist.'}
				</p>
				<!-- One label for one act, on both surfaces. The sentence beside it
				     already carries which state this is, and the modal it opens explains
				     the no-row case in full; a second word for the same door is how a
				     card and a page stop describing one thing. -->
				<Button
					size="sm"
					variant="ghost"
					class="h-8 px-2 text-xs font-normal"
					onclick={() => (bindOpen = true)}
				>
					Link my copy
				</Button>
			</div>
		{/if}
		<MediaPositions {comparison} {currentUserId} limit={ROWS} />
		{#if waiting.length}
			<p class="text-xs text-muted-foreground">
				{waiting.length === 1 ? `${firstName(waiting[0].user.name)} is` : `${waiting.length} are`} not
				in yet.
			</p>
		{/if}
		{#if watchingOnly}
			<!-- The one direction that moves, offered where the comparison actually
			     lives. Outside the header anchor, which navigates — a button inside it
			     never gets to act. It is an OFFER: a watcher who never takes it is in
			     this exactly as much as anybody else, so it brings no badge, no count
			     and no sentence about anything being unfinished.
			     There is deliberately no control for the reverse. Everybody else
			     agreed to an arrangement with a known set of people showing their
			     progress, and quietly stopping while carrying on reading changes that
			     for all of them; stepping out is the honest exit, and it lives in the
			     full view next to everything else that ends something. -->
			<Button
				size="sm"
				variant="ghost"
				class="-ml-2.5 gap-1.5"
				aria-label="Put your copy of {comparison.title} in too"
				onclick={() => (bindOpen = true)}
			>
				<Plus class="size-3.5" /> Put yours in too
			</Button>
		{/if}
	{/if}
</div>

<!-- One modal for all three moments — a person meets this act on a card and
     again on the full view, and it has to be one act either way, not two that
     almost agree. -->
<BindMediaModal
	bind:open={bindOpen}
	{comparison}
	moment={pending ? 'accept' : watchingOnly ? 'upgrade' : 'repair'}
	{busy}
	onConfirm={confirmBind}
	onWatchInstead={pending ? followAlong : undefined}
/>
