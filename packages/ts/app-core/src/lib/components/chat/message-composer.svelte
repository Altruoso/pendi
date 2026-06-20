<script lang="ts">
	import { onMount } from 'svelte';
	import { Textarea } from '@pendi/ui/textarea';
	import { Button } from '@pendi/ui/button';
	import { Send, X } from '@lucide/svelte';

	let {
		onSend,
		placeholder = 'Message…',
		disabled = false,
		replyingTo = null,
		onCancelReply
	}: {
		onSend: (text: string) => void;
		placeholder?: string;
		disabled?: boolean;
		/** Quoted message being replied to (null = composing normally). */
		replyingTo?: { senderName: string; text: string } | null;
		onCancelReply?: () => void;
	} = $props();

	let draft = $state('');
	let taEl = $state<HTMLTextAreaElement | null>(null);

	// On touch-primary devices (phones/tablets) Enter inserts a newline and you
	// send with the button — what every mobile chat app does. With a physical
	// keyboard (fine pointer) Enter sends and Shift+Enter adds a newline.
	let enterSends = $state(true);
	onMount(() => {
		enterSends = typeof matchMedia === 'undefined' || !matchMedia('(pointer: coarse)').matches;
	});

	// Focus the input when a reply starts, so you can type straight away.
	$effect(() => {
		if (replyingTo) taEl?.focus();
	});

	function submit() {
		const text = draft.trim();
		if (!text || disabled) return;
		draft = '';
		onSend(text);
	}
</script>

<!-- Pads by --sysnav-inset-bottom so the input clears the floating nav bar. -->
<div class="border-t pt-3" style="padding-bottom: max(0px, var(--sysnav-inset-bottom, 0px))">
	{#if replyingTo}
		<div
			class="mb-2 flex items-center gap-2 rounded-lg border-l-2 border-primary bg-muted/60 py-1.5 pr-1.5 pl-3"
		>
			<div class="min-w-0 flex-1">
				<p class="text-xs font-medium text-primary">Replying to {replyingTo.senderName}</p>
				<p class="truncate text-xs text-muted-foreground">{replyingTo.text}</p>
			</div>
			<button
				type="button"
				onclick={() => onCancelReply?.()}
				aria-label="Cancel reply"
				class="shrink-0 rounded-full p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
			>
				<X class="size-4" />
			</button>
		</div>
	{/if}

	<form
		class="flex items-end gap-2"
		onsubmit={(e) => {
			e.preventDefault();
			submit();
		}}
	>
		<Textarea
			bind:ref={taEl}
			bind:value={draft}
			{placeholder}
			rows={1}
			class="max-h-32 min-h-11 flex-1 resize-none"
			{disabled}
			onkeydown={(e) => {
				if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && enterSends) {
					e.preventDefault();
					submit();
				}
			}}
		/>
		<Button type="submit" size="icon" disabled={disabled || !draft.trim()} aria-label="Send">
			<Send class="size-4" />
		</Button>
	</form>
</div>
