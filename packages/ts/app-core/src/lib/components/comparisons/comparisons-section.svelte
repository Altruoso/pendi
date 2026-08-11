<script lang="ts">
	// The comparisons you share with one friend, or inside one circle — the body
	// of a section whose heading each host page writes in its own grammar, so
	// this component never imposes typography on a page it is a guest on.
	//
	// Sharing does not have to be a trade: the create form offers "both of us put
	// one in" and "just let them see mine", so the copy here promises neither.
	//
	// It renders the cards and the one way in. When there are none it is just the
	// invitation: no empty toolbar, no "0 comparisons".
	//
	// A WATCHER's offer to put a tracker in belongs on the CARD, not here, and
	// that is a decision rather than an omission. This component holds N
	// comparisons; the offer acts on exactly one, so at this level it could only
	// be a second picker asking which — two questions where the card asks none —
	// or one button per comparison, detached from the comparison it names. Worse,
	// a list-level line has no subject and so has no way to stay neutral: with
	// nothing to point at, "you could put yours in" can only be addressed at the
	// person, which is the nag this feature refuses to be. The card already shows
	// it once, next to the numbers it would join.
	import { onMount } from 'svelte';
	import type { ComparisonScope } from '@pendi/types';
	import { Button } from '@pendi/ui/button';
	import { Plus } from '@lucide/svelte';
	import { comparisons } from '$lib/comparisons.svelte.js';
	import { inCircle, withFriend } from '$lib/comparison-view.js';
	import ComparisonCard from './comparison-card.svelte';
	import StartComparisonModal from './start-comparison-modal.svelte';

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

	// Idempotent: opens the live wiring so an open chart follows anyone's logging.
	onMount(() => comparisons.start());

	const all = $derived(comparisons.list());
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
			<ComparisonCard comparison={c} {currentUserId} />
		{/each}
		{#if !mine.length}
			<p class="text-xs text-muted-foreground">
				{scope === 'friend'
					? `Pick something you both keep an eye on — or just let them see how yours is going.`
					: `Pick something the circle keeps an eye on — or just let them see how yours is going.`}
			</p>
		{/if}
		<Button size="sm" variant="outline" class="gap-1.5" onclick={() => (startOpen = true)}>
			<Plus class="size-4" /> Track something together
		</Button>
	</div>
{/if}

<StartComparisonModal bind:open={startOpen} {scope} {audienceId} {audienceLabel} />
