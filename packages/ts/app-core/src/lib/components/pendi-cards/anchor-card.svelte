<script lang="ts">
	// The "filled-out form" card: an anchor was created/updated by a chat tool.
	// Field rows mirror the manual editor's fields (only what was written), and
	// Edit hands off to that editor via the life-intent store — the created
	// thing stays editable, exactly like DESIGN.md's prefilled-form rule.
	import type { ChatCard } from '@pendi/types';
	import { Button } from '@pendi/ui/button';
	import { Pencil } from '@lucide/svelte';
	import type { LifeEditRequest } from '$lib/life-intent.svelte.js';
	import { ANCHOR_META, FORM_EDIT_ANCHORS } from './anchor-meta.js';

	let {
		card,
		onEdit
	}: {
		card: Extract<ChatCard, { kind: 'anchor' }>;
		onEdit?: (req: LifeEditRequest) => void;
	} = $props();

	const meta = $derived(ANCHOR_META[card.anchor]);
	const Icon = $derived(meta.icon);
	// The same gate the preview card states as the rule: offer the hand-off only
	// where a manual surface can receive it. A caller passing `onEdit` says the
	// CHAT can route an intent, not that this anchor has anywhere to route it —
	// `settings` and `block` never did, and drew a button that went nowhere.
	const canEdit = $derived(FORM_EDIT_ANCHORS.has(card.anchor));
</script>

<div class="w-fit max-w-full min-w-56 rounded-xl border bg-card p-3">
	<div class="flex items-center gap-2">
		<span
			class="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary"
		>
			<Icon class="size-3.5" />
		</span>
		<p class="min-w-0 flex-1 truncate text-sm font-medium">{card.title}</p>
		<span class="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
			{card.verb}
		</span>
	</div>
	{#if card.fields.length}
		<dl class="mt-2.5 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
			{#each card.fields as f (f.label)}
				<dt class="text-xs text-muted-foreground">{f.label}</dt>
				<dd class="text-xs">{f.value}</dd>
			{/each}
		</dl>
	{/if}
	{#if onEdit && canEdit}
		<div class="mt-2 flex justify-end border-t pt-2">
			<Button
				variant="ghost"
				size="sm"
				class="h-10 gap-1.5 px-3 text-xs text-muted-foreground"
				onclick={() => onEdit({ anchor: card.anchor, entityId: card.entityId, label: card.title })}
			>
				<Pencil class="size-3.5" /> Edit in form
			</Button>
		</div>
	{/if}
</div>
