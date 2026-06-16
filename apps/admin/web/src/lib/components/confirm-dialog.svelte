<script lang="ts">
	import * as Dialog from '@pendi/ui/dialog';
	import { Button } from '@pendi/ui/button';

	let {
		open = $bindable(false),
		title,
		description,
		confirmLabel = 'Confirm',
		destructive = false,
		loading = false,
		onConfirm
	}: {
		open?: boolean;
		title: string;
		description?: string;
		confirmLabel?: string;
		destructive?: boolean;
		loading?: boolean;
		onConfirm: () => void;
	} = $props();
</script>

<Dialog.Root bind:open>
	<Dialog.Content class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>{title}</Dialog.Title>
			{#if description}<Dialog.Description>{description}</Dialog.Description>{/if}
		</Dialog.Header>
		<Dialog.Footer>
			<Button variant="ghost" type="button" disabled={loading} onclick={() => (open = false)}>
				Cancel
			</Button>
			<Button
				variant={destructive ? 'destructive' : 'default'}
				disabled={loading}
				onclick={() => onConfirm()}
			>
				{loading ? 'Working…' : confirmLabel}
			</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
