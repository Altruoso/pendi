<script lang="ts">
	// A full emoji picker for message reactions: a quick-reactions row, a search
	// box (matches custom emoji by shortcode/keyword AND unicode emoji by name),
	// then a scrollable browse of the viewer's custom emoji + every unicode
	// category. The unicode dataset is maintained (unicode-emoji-json) and
	// lazy-loaded on first open. Emits the chosen reaction; the bubble forwards it.
	import * as Popover from '@pendi/ui/popover';
	import Loader from '@pendi/ui/loader';
	import { Input } from '@pendi/ui/input';
	import { SmilePlus, Search } from '@lucide/svelte';
	import type { ReactionKind } from '@pendi/types';
	import { emojiCatalog } from '$lib/emoji-catalog.svelte.js';
	import { unicodeEmoji } from '$lib/unicode-emoji.svelte.js';

	let {
		onreact,
		align = 'start'
	}: {
		onreact: (p: { value: string; kind: ReactionKind; imageUrl?: string }) => void;
		align?: 'start' | 'center' | 'end';
	} = $props();

	const QUICK = ['👍', '❤️', '😂', '😮', '😢', '🙏', '🎉', '🔥'];
	let open = $state(false);
	let query = $state('');

	const myEmoji = $derived(emojiCatalog.self());

	$effect(() => {
		if (open) {
			emojiCatalog.self();
			unicodeEmoji.ensure();
		}
	});

	const q = $derived(query.trim().toLowerCase());
	const filteredCustom = $derived(
		q
			? myEmoji.entries.filter((e) => [e.shortcode, ...e.keywords].some((h) => h.includes(q)))
			: myEmoji.entries
	);
	const unicodeMatches = $derived(q ? unicodeEmoji.search(q) : []);

	function pickUnicode(value: string) {
		onreact({ value, kind: 'unicode' });
		open = false;
	}
	function pickCustom(e: { shortcode: string; url: string }) {
		onreact({ value: e.shortcode, kind: 'custom', imageUrl: e.url });
		open = false;
	}
</script>

<Popover.Root bind:open>
	<Popover.Trigger
		class="shrink-0 self-center rounded-full p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
		aria-label="Add a reaction"
		title="React"
	>
		<SmilePlus class="size-3.5" />
	</Popover.Trigger>
	<Popover.Content class="w-80 p-0" {align} side="top">
		<!-- Quick reactions -->
		<div class="flex gap-0.5 border-b p-2">
			{#each QUICK as quni (quni)}
				<button
					type="button"
					onclick={() => pickUnicode(quni)}
					class="flex-1 rounded p-1 text-xl leading-none transition-colors hover:bg-accent"
				>
					{quni}
				</button>
			{/each}
		</div>

		<!-- Search -->
		<div class="relative p-2">
			<Search
				class="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted-foreground"
			/>
			<Input bind:value={query} placeholder="Search emoji…" class="h-8 pl-9 text-xs" />
		</div>

		<!-- Browse / search results -->
		<div class="scroll-fade-y max-h-72 overflow-y-auto px-2 pb-2 [--scroll-fade:8px]">
			{#if filteredCustom.length}
				<p
					class="mb-1 px-0.5 text-[10px] font-semibold tracking-wide text-muted-foreground uppercase"
				>
					Custom
				</p>
				<div class="mb-2 grid grid-cols-8 gap-1">
					{#each filteredCustom as e (e.shortcode + e.url)}
						<button
							type="button"
							onclick={() => pickCustom(e)}
							title={`:${e.shortcode}:`}
							class="flex aspect-square items-center justify-center rounded hover:bg-accent"
						>
							<img src={e.url} alt={e.shortcode} loading="lazy" class="h-6 w-6 object-contain" />
						</button>
					{/each}
				</div>
			{/if}

			{#if q}
				<!-- Search: matching unicode emoji by name/slug -->
				{#if unicodeMatches.length}
					<div class="grid grid-cols-8 gap-1">
						{#each unicodeMatches as e (e.slug)}
							<button
								type="button"
								onclick={() => pickUnicode(e.emoji)}
								title={e.name}
								class="flex aspect-square items-center justify-center rounded text-xl leading-none hover:bg-accent"
							>
								{e.emoji}
							</button>
						{/each}
					</div>
				{/if}
				{#if filteredCustom.length === 0 && unicodeMatches.length === 0}
					<p class="py-6 text-center text-xs text-muted-foreground">
						{unicodeEmoji.loaded ? `No emoji match “${query}”.` : 'Loading emoji…'}
					</p>
				{/if}
			{:else if !unicodeEmoji.loaded}
				<div class="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
					<Loader size="sm" /> Loading emoji…
				</div>
			{:else}
				<!-- Browse: all unicode categories -->
				{#each unicodeEmoji.groups as cat (cat.slug)}
					<p
						class="mt-2 mb-1 px-0.5 text-[10px] font-semibold tracking-wide text-muted-foreground uppercase"
					>
						{cat.name}
					</p>
					<div class="grid grid-cols-8 gap-1">
						{#each cat.emojis as e (e.slug)}
							<button
								type="button"
								onclick={() => pickUnicode(e.emoji)}
								title={e.name}
								class="flex aspect-square items-center justify-center rounded text-xl leading-none hover:bg-accent"
							>
								{e.emoji}
							</button>
						{/each}
					</div>
				{/each}
			{/if}
		</div>
	</Popover.Content>
</Popover.Root>
