<script lang="ts">
	import type { Message } from '@pendi/types';
	import { Flag, Reply } from '@lucide/svelte';
	import AvatarChip from '$lib/components/circles/avatar-chip.svelte';
	import { formatClock } from '$lib/time-format.js';

	let {
		message,
		grouped = false,
		isOwn = false,
		showSender = false,
		onreply,
		onjump,
		onreport
	}: {
		message: Message;
		grouped?: boolean;
		/** Right-aligned when this is the signed-in user's own message. */
		isOwn?: boolean;
		/** Show the sender's name above others' bubbles (circle group threads). */
		showSender?: boolean;
		/** Start a reply to this message. */
		onreply?: () => void;
		/** Jump to (scroll to) the quoted parent message by id. */
		onjump?: (id: string) => void;
		/** Report this message (only offered for other people's messages). */
		onreport?: () => void;
	} = $props();

	const time = $derived(formatClock(new Date(message.createdAt)));
	// Optimistic messages carry a temp id until the server echoes the real one.
	const pending = $derived(message.id.startsWith('tmp-'));
</script>

{#snippet replyButton()}
	{#if onreply && !pending}
		<button
			type="button"
			onclick={onreply}
			aria-label="Reply to this message"
			title="Reply"
			class="shrink-0 rounded-full p-1.5 text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
		>
			<Reply class="size-3.5" />
		</button>
	{/if}
{/snippet}

{#snippet quote()}
	{#if message.replyTo}
		{@const rep = message.replyTo}
		<button
			type="button"
			onclick={() => onjump?.(rep.id)}
			class="mb-1.5 block w-full rounded-md border-l-2 border-primary/60 bg-foreground/5 px-2 py-1 text-left transition-colors hover:bg-foreground/10"
		>
			<span class="block text-[11px] font-medium text-primary/90">{rep.senderName}</span>
			<span class="block truncate text-xs text-muted-foreground">{rep.text}</span>
		</button>
	{/if}
{/snippet}

{#if isOwn}
	<div class={['group flex items-end justify-end gap-1.5', grouped ? 'mt-0.5' : 'mt-2']}>
		{@render replyButton()}
		<div class="max-w-[85%]">
			<div
				data-mid={message.id}
				class={[
					'rounded-2xl rounded-br-md bg-primary/10 px-4 py-2.5 text-sm break-words whitespace-pre-wrap transition-shadow',
					pending && 'opacity-60'
				]}
			>
				{@render quote()}
				{message.text}
			</div>
			{#if !grouped}
				<p class="mt-0.5 pr-1 text-right text-[10px] tabular-nums text-muted-foreground">{time}</p>
			{/if}
		</div>
	</div>
{:else}
	<div class={['group flex justify-start gap-2', grouped ? 'mt-0.5' : 'mt-2']}>
		<div class="w-8 shrink-0">
			{#if !grouped}<AvatarChip user={message.sender} class="size-8" />{/if}
		</div>
		<div class="max-w-[85%]">
			{#if !grouped && showSender}
				<p class="mb-0.5 pl-1 text-xs font-medium text-muted-foreground">{message.sender.name}</p>
			{/if}
			<div class="flex items-center gap-1.5">
				<div
					data-mid={message.id}
					class="rounded-2xl rounded-bl-md border bg-card px-4 py-2.5 text-sm break-words whitespace-pre-wrap transition-shadow"
				>
					{@render quote()}
					{message.text}
				</div>
				{@render replyButton()}
				{#if onreport}
					<button
						type="button"
						onclick={onreport}
						aria-label="Report this message"
						title="Report"
						class="shrink-0 rounded-full p-1.5 text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
					>
						<Flag class="size-3.5" />
					</button>
				{/if}
			</div>
			{#if !grouped}
				<p class="mt-0.5 pl-1 text-[10px] tabular-nums text-muted-foreground">{time}</p>
			{/if}
		</div>
	</div>
{/if}
