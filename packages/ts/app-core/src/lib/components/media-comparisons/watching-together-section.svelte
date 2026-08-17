<script lang="ts">
	// The titles you're watching alongside one friend, or inside one circle — the
	// body of a section whose heading each host page writes in its own grammar,
	// so this component never imposes typography on a page it is a guest on.
	//
	// It renders the cards and the one way in. When there are none it is just the
	// invitation: no empty toolbar, no "0 titles".
	//
	// A WATCHER's offer to put their copy in belongs on the CARD, not here. This
	// component holds N comparisons; the offer acts on exactly one, so at this
	// level it could only be a second picker asking which — or one button per
	// comparison, detached from the title it names. A list-level line also has no
	// subject and so no way to stay neutral: with nothing to point at, "you could
	// put yours in" can only be addressed at the person, which is the nag this
	// feature refuses to be.
	import { onMount } from 'svelte';
	import type { ComparisonScope } from '@pendi/types';
	import { Button } from '@pendi/ui/button';
	import { Plus } from '@lucide/svelte';
	import { mediaComparisons } from '$lib/media-comparisons.svelte.js';
	import { inCircle, withFriend } from '$lib/media-comparison-view.js';
	import MediaComparisonCard from './media-comparison-card.svelte';
	import StartMediaComparisonModal from './start-media-comparison-modal.svelte';

	let {
		scope,
		audienceId,
		audienceLabel,
		currentUserId
	}: {
		scope: ComparisonScope;
		/** A friend's user id, or a circle id — read through `scope`. */
		audienceId: string;
		/** Who it's with, for the copy. */
		audienceLabel: string;
		currentUserId: string;
	} = $props();

	// Idempotent: opens the live wiring, so a card follows anybody marking an
	// episode on a title it holds instead of waiting for the next mount.
	onMount(() => mediaComparisons.start());

	const all = $derived(mediaComparisons.list());
	const mine = $derived(
		all === undefined
			? undefined
			: scope === 'friend'
				? withFriend(all, audienceId)
				: inCircle(all, audienceId)
	);

	let startOpen = $state(false);
</script>

{#if mine === undefined}
	<div class="h-24 animate-pulse rounded-xl bg-muted"></div>
{:else}
	<div class="space-y-2">
		{#each mine as c (c.id)}
			<MediaComparisonCard comparison={c} {currentUserId} />
		{/each}
		{#if !mine.length}
			<!-- Arrangement words, not role words. "Follow along" is this feature's
			     name for the ONE-WAY arrangement, so using it for the ordinary mutual
			     one made the same phrase mean both things two lines apart. -->
			<p class="text-xs text-muted-foreground">
				{scope === 'friend'
					? `A show or a book you're both somewhere in — see how far the other has got, without spoiling it.`
					: `A show or a book the circle is somewhere in — see how far everyone has got, without spoiling it.`}
			</p>
		{/if}
		<Button size="sm" variant="outline" class="gap-1.5" onclick={() => (startOpen = true)}>
			<Plus class="size-4" /> Watch something together
		</Button>
	</div>
{/if}

<StartMediaComparisonModal bind:open={startOpen} {scope} {audienceId} {audienceLabel} />
