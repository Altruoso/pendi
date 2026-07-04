<script lang="ts">
	// Slim confirmation for a removal — quiet, factual, no ceremony.
	import type { ChatCard } from '@pendi/types';
	import { CircleX } from '@lucide/svelte';
	import { ANCHOR_META } from './anchor-meta.js';

	let { card }: { card: Extract<ChatCard, { kind: 'removed' }> } = $props();
</script>

<div
	class="flex w-fit max-w-full items-center gap-1.5 rounded-full border bg-muted/40 px-2.5 py-1 text-xs text-muted-foreground"
>
	<CircleX class="size-3" />
	<span class="truncate">Removed {ANCHOR_META[card.anchor].noun} — {card.title}</span>
</div>
