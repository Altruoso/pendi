<script lang="ts">
	// A self-contained "pick ANY emoji" control: a compact trigger showing the
	// current glyph, opening a Popover with a search box + the full categorized
	// Unicode set (lazy-loaded from `unicode-emoji-json`, the same maintained
	// dataset the chat composer uses). Drop-in for any emoji field — tracker &
	// group icons, etc. Portals to the body, so it works inside a modal/sheet.
	import { Search } from '@lucide/svelte';
	import { cn } from '$lib/utils.js';
	import * as Popover from '$lib/components/ui/popover/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import { unicodeEmoji } from '$lib/unicode-emoji.svelte.js';

	let {
		value,
		onSelect,
		class: className,
		placeholder = '🙂',
		title = 'Pick an emoji'
	}: {
		/** The currently chosen glyph (shown in the trigger). */
		value?: string;
		/** Called with the chosen unicode glyph. */
		onSelect: (emoji: string) => void;
		/** Extra classes for the trigger button. */
		class?: string;
		/** Faint glyph shown in the trigger when nothing is chosen yet. */
		placeholder?: string;
		title?: string;
	} = $props();

	let open = $state(false);
	let query = $state('');

	$effect(() => {
		if (open) unicodeEmoji.ensure();
	});

	const results = $derived(query.trim() ? unicodeEmoji.search(query, 96) : []);

	function pick(emoji: string) {
		onSelect(emoji);
		open = false;
		query = '';
	}
</script>

<Popover.Root bind:open>
	<Popover.Trigger
		{title}
		class={cn(
			'flex size-9 shrink-0 items-center justify-center rounded-lg border text-lg transition-colors hover:bg-muted/60',
			className
		)}
	>
		{#if value}{value}{:else}<span class="opacity-40">{placeholder}</span>{/if}
	</Popover.Trigger>
	<Popover.Content class="w-72 p-0" align="start">
		<div class="border-b p-2">
			<div class="flex items-center gap-2 rounded-md bg-muted px-2 py-1">
				<Search class="size-4 text-muted-foreground" />
				<input
					type="text"
					bind:value={query}
					placeholder="Search emoji…"
					class="flex-1 bg-transparent text-sm placeholder:text-muted-foreground focus:outline-none"
				/>
			</div>
		</div>

		<div class="max-h-64 overflow-y-auto p-2">
			{#if query.trim()}
				{#if results.length}
					<div class="grid grid-cols-8 gap-0.5">
						{#each results as e (e.slug)}
							<button
								type="button"
								title={e.name}
								class="flex size-8 items-center justify-center rounded text-lg hover:bg-accent"
								onclick={() => pick(e.emoji)}>{e.emoji}</button
							>
						{/each}
					</div>
				{:else}
					<p class="py-6 text-center text-sm text-muted-foreground">No emoji found</p>
				{/if}
			{:else if unicodeEmoji.loaded}
				{#each unicodeEmoji.groups as group (group.slug)}
					<div class="mb-2">
						<div
							class="mb-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase"
						>
							{group.name}
						</div>
						<div class="grid grid-cols-8 gap-0.5">
							{#each group.emojis as e (e.slug)}
								<button
									type="button"
									title={e.name}
									class="flex size-8 items-center justify-center rounded text-lg hover:bg-accent"
									onclick={() => pick(e.emoji)}>{e.emoji}</button
								>
							{/each}
						</div>
					</div>
				{/each}
			{:else}
				<p class="py-6 text-center text-sm text-muted-foreground">Loading emoji…</p>
			{/if}
		</div>
	</Popover.Content>
</Popover.Root>
