<script lang="ts">
	// The single entry point the chat renders per tool use: rich card when the
	// tool attached one, today's plain chip otherwise (which is also how every
	// pre-card history row keeps rendering).
	import type { ChatToolUse } from '@pendi/types';
	import { Check } from '@lucide/svelte';
	import type { LifeEditRequest } from '$lib/life-intent.svelte.js';
	import MediaCard from './media-card.svelte';
	import AnchorCard from './anchor-card.svelte';
	import RemovedCard from './removed-card.svelte';
	import PreviewCard from './preview-card.svelte';
	import MediaPickerCard from './media-picker-card.svelte';

	let {
		tool,
		onEdit,
		onConfirm,
		onCancel,
		onEditPreview,
		onEditPreviewForm,
		onPickMedia,
		live = true
	}: {
		tool: ChatToolUse;
		onEdit?: (req: LifeEditRequest) => void;
		/** Preview-card actions — commit / dismiss / conversational tweak. */
		onConfirm?: () => void;
		onCancel?: () => void;
		onEditPreview?: () => void;
		/** Preview "Edit in form" — hand the proposal to the manual editor. */
		onEditPreviewForm?: (req: LifeEditRequest) => void;
		/** Picker-card action — add the tapped tile's title to the library. */
		onPickMedia?: (index: number) => void;
		/** Only the latest unanswered preview/picker is interactive. */
		live?: boolean;
	} = $props();
</script>

{#if tool.card?.kind === 'media'}
	<MediaCard card={tool.card} />
{:else if tool.card?.kind === 'anchor'}
	<AnchorCard card={tool.card} {onEdit} />
{:else if tool.card?.kind === 'removed'}
	<RemovedCard card={tool.card} />
{:else if tool.card?.kind === 'preview'}
	<PreviewCard
		card={tool.card}
		{onConfirm}
		{onCancel}
		onAskPendi={onEditPreview}
		onEditForm={onEditPreviewForm}
		{live}
	/>
{:else if tool.card?.kind === 'media_picker'}
	<MediaPickerCard card={tool.card} onPick={onPickMedia} {live} />
{:else}
	<div
		class="flex items-center gap-1.5 rounded-full border bg-muted/40 px-2.5 py-1 text-xs text-muted-foreground"
	>
		<Check class="size-3 text-primary" />
		{tool.summary}
	</div>
{/if}
