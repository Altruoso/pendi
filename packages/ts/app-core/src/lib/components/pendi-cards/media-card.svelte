<script lang="ts">
	// Poster card: a tracked library/media item, rendered in the Pendi chat.
	// imageUrl arrives https-guarded from the agent's card builders (provider
	// CDN art) or as a bundled asset path from the welcome demo's mock cards;
	// no art → the kind icon.
	import type { ChatCard } from '@pendi/types';
	import { Check, Clapperboard } from '@lucide/svelte';

	let { card }: { card: Extract<ChatCard, { kind: 'media' }> } = $props();
</script>

<div class="flex w-fit max-w-full items-center gap-3 rounded-xl border bg-card p-2.5 pr-4">
	{#if card.imageUrl}
		<img
			src={card.imageUrl}
			alt=""
			loading="lazy"
			class="h-16 w-12 shrink-0 rounded-md border object-cover"
		/>
	{:else}
		<div
			class="flex h-16 w-12 shrink-0 items-center justify-center rounded-md border bg-muted text-muted-foreground"
		>
			<Clapperboard class="size-5" />
		</div>
	{/if}
	<div class="min-w-0">
		<p class="truncate text-sm font-medium">{card.title}</p>
		{#if card.subtitle}
			<p class="truncate text-xs text-muted-foreground">{card.subtitle}</p>
		{:else}
			<p class="text-xs text-muted-foreground capitalize">{card.mediaKind}</p>
		{/if}
		<p class="mt-1 flex items-center gap-1 text-xs font-medium text-primary">
			<Check class="size-3" /> In your library
		</p>
	</div>
</div>
