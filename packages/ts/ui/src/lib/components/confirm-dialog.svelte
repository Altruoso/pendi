<script lang="ts">
	import * as Dialog from '$lib/components/ui/dialog/index.js';
	import { Button } from '$lib/components/ui/button/index.js';

	/**
	 * A passive confirm popup for actions that can't be undone (the sanctioned
	 * bare-Dialog case — never an input surface). Loss-framed by convention: the
	 * title names what's at stake, the dismiss reads as keeping it ("Keep it"),
	 * and `destructive` styles the commit. Generic — no app/store coupling.
	 */
	let {
		open = $bindable(false),
		title,
		description,
		confirmLabel,
		cancelLabel = 'Cancel',
		destructive = false,
		onConfirm
	}: {
		open?: boolean;
		title: string;
		description?: string;
		confirmLabel: string;
		cancelLabel?: string;
		destructive?: boolean;
		onConfirm: () => void;
	} = $props();
</script>

<Dialog.Root bind:open>
	<Dialog.Content class="sm:max-w-sm" showCloseButton={false}>
		<Dialog.Header>
			<Dialog.Title>{title}</Dialog.Title>
			{#if description}
				<Dialog.Description>{description}</Dialog.Description>
			{/if}
		</Dialog.Header>
		<Dialog.Footer class="gap-2">
			<Button variant="outline" onclick={() => (open = false)}>{cancelLabel}</Button>
			<Button
				variant={destructive ? 'destructive' : 'default'}
				onclick={() => {
					open = false;
					onConfirm();
				}}
			>
				{confirmLabel}
			</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
