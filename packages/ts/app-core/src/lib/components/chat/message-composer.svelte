<script lang="ts">
	import { onMount } from 'svelte';
	import { Textarea } from '@pendi/ui/textarea';
	import { Button } from '@pendi/ui/button';
	import { Send } from '@lucide/svelte';

	let {
		onSend,
		placeholder = 'Message…',
		disabled = false
	}: {
		onSend: (text: string) => void;
		placeholder?: string;
		disabled?: boolean;
	} = $props();

	let draft = $state('');

	// On touch-primary devices (phones/tablets) Enter inserts a newline and you
	// send with the button — what every mobile chat app does. With a physical
	// keyboard (fine pointer) Enter sends and Shift+Enter adds a newline.
	let enterSends = $state(true);
	onMount(() => {
		enterSends = typeof matchMedia === 'undefined' || !matchMedia('(pointer: coarse)').matches;
	});

	function submit() {
		const text = draft.trim();
		if (!text || disabled) return;
		draft = '';
		onSend(text);
	}
</script>

<!-- Pads by --sysnav-inset-bottom so the input clears the floating nav bar. -->
<form
	class="flex items-end gap-2 border-t pt-3"
	style="padding-bottom: max(0px, var(--sysnav-inset-bottom, 0px))"
	onsubmit={(e) => {
		e.preventDefault();
		submit();
	}}
>
	<Textarea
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
