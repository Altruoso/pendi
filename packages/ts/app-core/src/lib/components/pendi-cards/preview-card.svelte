<script lang="ts">
	// Pre-commit PREVIEW card: the filled-out form a chat tool WILL write, shown
	// pending with Confirm / Edit / Cancel. Nothing is saved until the user
	// confirms; Confirm/Cancel send a follow-up turn, Edit stages a
	// conversational tweak. Only the latest, still-unanswered preview is `live`
	// (interactive) — historical/answered previews render read-only so a reload
	// can't double-commit.
	import type { ChatCard } from '@pendi/types';
	import { Button } from '@pendi/ui/button';
	import { Check, Clapperboard, Pencil, X } from '@lucide/svelte';
	import { ANCHOR_META } from './anchor-meta.js';

	let {
		card,
		onConfirm,
		onEdit,
		onCancel,
		live = true
	}: {
		card: Extract<ChatCard, { kind: 'preview' }>;
		onConfirm?: () => void;
		onEdit?: () => void;
		onCancel?: () => void;
		live?: boolean;
	} = $props();

	const meta = $derived(ANCHOR_META[card.anchor]);
	const Icon = $derived(meta.icon);
	const destructive = $derived(card.action === 'remove');
	const actionLabel = $derived(
		card.action === 'create' ? 'Add' : card.action === 'remove' ? 'Remove' : 'Update'
	);
</script>

<div
	class="w-fit max-w-full min-w-56 rounded-xl border border-dashed bg-card p-3 {live
		? ''
		: 'opacity-60'}"
>
	<div class="flex items-center gap-2.5">
		{#if card.imageUrl}
			<img
				src={card.imageUrl}
				alt=""
				loading="lazy"
				class="h-14 w-10 shrink-0 rounded-md border object-cover"
			/>
		{:else}
			<span
				class="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary"
			>
				{#if card.anchor === 'media'}
					<Clapperboard class="size-3.5" />
				{:else}
					<Icon class="size-3.5" />
				{/if}
			</span>
		{/if}
		<p class="min-w-0 flex-1 truncate text-sm font-medium">{card.title}</p>
		<span
			class="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium {destructive
				? 'bg-destructive/15 text-destructive'
				: 'bg-amber-500/15 text-amber-600 dark:text-amber-400'}"
		>
			{actionLabel}?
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

	{#if live}
		<div class="mt-3 flex items-center gap-1.5 border-t pt-2.5">
			<Button
				size="sm"
				variant={destructive ? 'destructive' : 'default'}
				class="h-7 gap-1.5 px-2.5 text-xs"
				onclick={() => onConfirm?.()}
			>
				<Check class="size-3" /> Confirm
			</Button>
			{#if onEdit}
				<Button
					size="sm"
					variant="ghost"
					class="h-7 gap-1.5 px-2 text-xs text-muted-foreground"
					onclick={() => onEdit?.()}
				>
					<Pencil class="size-3" /> Edit
				</Button>
			{/if}
			<Button
				size="sm"
				variant="ghost"
				class="ml-auto h-7 gap-1.5 px-2 text-xs text-muted-foreground"
				onclick={() => onCancel?.()}
			>
				<X class="size-3" /> Cancel
			</Button>
		</div>
	{/if}
</div>
