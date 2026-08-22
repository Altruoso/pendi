<script lang="ts">
	// The comparisons shared with one friend or inside one circle — the BODY only:
	// each host page writes the heading in its own grammar, so this never imposes
	// typography on a page it is a guest on.
	//
	// A watcher's offer to put a tracker in is on the CARD, not here, and that is a
	// decision rather than an omission: this component holds N comparisons and the
	// offer acts on exactly one, so a list-level line has no subject to point at
	// and can only be addressed at the person.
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
