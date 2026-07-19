<script lang="ts">
	// Poster-strip PICKER: media search matches as a swipeable carousel. Each
	// tile carries its own track_media commit payload — a tap adds exactly that
	// title (the parent routes it through the same per-card commit endpoint a
	// preview's Confirm uses). `added` renders the durable settled state, so a
	// reloaded chat shows what was picked instead of re-offering the tile.
	// imageUrl is https-guarded at the source (agent cards.ts), same as MediaCard.
	import type { ChatCard } from '@pendi/types';
	import { Check, Clapperboard, Plus } from '@lucide/svelte';

	let {
		card,
		onPick,
		live = true
	}: {
		card: Extract<ChatCard, { kind: 'media_picker' }>;
		/** Tap handler for tile `index` — absent renders the strip read-only. */
		onPick?: (index: number) => void;
		/** Only the latest unanswered turn's strip is tappable (same rule as
		 *  preview cards); Added badges keep rendering either way. */
		live?: boolean;
	} = $props();
</script>

<div
	class="scroll-fade-x -mx-1 flex max-w-full snap-x gap-2 overflow-x-auto px-4 pb-1 scroll-pl-4 [--scroll-fade:1rem]"
>
	{#each card.items as item, i (i)}
		{@const tappable = live && !item.added && !!onPick}
		<button
			type="button"
			class="w-24 shrink-0 snap-start rounded-xl border bg-card p-1.5 text-left transition-colors {tappable
				? 'hover:border-primary/50 active:scale-[0.98]'
				: ''} {!live && !item.added ? 'opacity-60' : ''}"
			disabled={!tappable}
			aria-label={item.added ? `${item.title} — added` : `Add ${item.title}`}
			onclick={() => tappable && onPick?.(i)}
		>
			<div class="relative">
				{#if item.imageUrl}
					<img
						src={item.imageUrl}
						alt=""
						loading="lazy"
						class="h-32 w-full rounded-md border object-cover"
					/>
				{:else}
					<div
						class="flex h-32 w-full items-center justify-center rounded-md border bg-muted text-muted-foreground"
					>
						<Clapperboard class="size-6" />
					</div>
				{/if}
				{#if item.added}
					<span
						class="absolute right-1 bottom-1 flex items-center gap-0.5 rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-medium text-primary-foreground"
					>
						<Check class="size-2.5" /> Added
					</span>
				{:else if tappable}
					<span
						class="absolute right-1 bottom-1 flex items-center gap-0.5 rounded-full border bg-card/90 px-1.5 py-0.5 text-[10px] font-medium text-foreground"
					>
						<Plus class="size-2.5" /> Add
					</span>
				{/if}
			</div>
			<p class="mt-1.5 line-clamp-2 text-xs leading-tight font-medium">{item.title}</p>
			{#if item.subtitle}
				<p class="mt-0.5 truncate text-[10px] text-muted-foreground">{item.subtitle}</p>
			{/if}
		</button>
	{/each}
</div>
