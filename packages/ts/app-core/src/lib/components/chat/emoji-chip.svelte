<script lang="ts">
	// A rendered custom emoji / sticker in a message. When it's someone else's
	// emoji you don't already have, clicking it opens a small popover to quick-add
	// it to your library — as an emoji OR a sticker (same art, your choice). Your
	// own emoji (and ones already in your library) render as a plain image.
	import * as Popover from '@pendi/ui/popover';
	import Loader from '@pendi/ui/loader';
	import { Button } from '@pendi/ui/button';
	import { Smile, Sticker } from '@lucide/svelte';
	import { cn } from '@pendi/ui/utils';
	import { toast } from 'svelte-sonner';
	import { api } from '$lib/api.js';
	import { errorMessage } from '$lib/error-message.js';
	import { emojiAddFallback } from '$lib/social-copy.js';
	import { emojiCatalog } from '$lib/emoji-catalog.svelte.js';

	let {
		url,
		shortcode,
		sticker = false,
		big = false,
		fromUserId,
		addable = false
	}: {
		url: string;
		shortcode: string;
		/** Rendered large (`::code::` syntax). */
		sticker?: boolean;
		/** Emoji-only message — render the inline emoji a bit larger. */
		big?: boolean;
		/** The message sender (whose library this emoji is copied from). */
		fromUserId: string;
		/** True when the viewer may add it (not their own message). */
		addable?: boolean;
	} = $props();

	let open = $state(false);
	let saving = $state(false);
	let saved = $state(false);

	// Don't offer to add what's already in the viewer's own library.
	const have = $derived(emojiCatalog.self().map.has(shortcode));
	const canAdd = $derived(addable && !have && !saved);

	const imgClass = $derived(
		cn(
			'inline-block w-auto object-contain align-[-0.2em]',
			sticker ? 'h-28 max-w-[8rem]' : big ? 'h-12' : 'h-[1.4em]'
		)
	);
	const alt = $derived((sticker ? '::' : ':') + shortcode + (sticker ? '::' : ':'));

	async function add(kind: 'emoji' | 'sticker') {
		if (saving) return;
		saving = true;
		try {
			await api.saveEmojiToLibrary({ fromUserId, shortcode, kind });
			emojiCatalog.refreshSelf();
			saved = true;
			open = false;
			toast.success(`Added :${shortcode}: to your library`);
		} catch (e) {
			toast.error(errorMessage(e, emojiAddFallback(shortcode)));
		} finally {
			saving = false;
		}
	}
</script>

{#if canAdd}
	<Popover.Root bind:open>
		<Popover.Trigger
			class="inline cursor-pointer align-baseline"
			title={`Add :${shortcode}: to your library`}
		>
			<img src={url} {alt} loading="lazy" draggable="false" class={imgClass} />
		</Popover.Trigger>
		<Popover.Content class="w-auto max-w-56 p-3" side="top">
			<div class="flex items-center gap-2">
				<img src={url} alt="" class="h-10 w-10 shrink-0 object-contain" />
				<div class="min-w-0">
					<p class="truncate font-mono text-xs">
						{(sticker ? '::' : ':') + shortcode + (sticker ? '::' : ':')}
					</p>
					<p class="text-[11px] text-muted-foreground">Add to your library</p>
				</div>
			</div>
			<div class="mt-2 flex gap-1.5">
				<Button size="sm" class="flex-1" disabled={saving} onclick={() => add('emoji')}>
					{#if saving}<Loader size="sm" />{:else}<Smile class="size-3.5" />{/if}
					Emoji
				</Button>
				<Button
					size="sm"
					variant="outline"
					class="flex-1"
					disabled={saving}
					onclick={() => add('sticker')}
				>
					<Sticker class="size-3.5" /> Sticker
				</Button>
			</div>
		</Popover.Content>
	</Popover.Root>
{:else}
	<img src={url} {alt} title={`:${shortcode}:`} loading="lazy" draggable="false" class={imgClass} />
{/if}
