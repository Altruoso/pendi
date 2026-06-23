<script lang="ts">
	import * as Dialog from '@pendi/ui/dialog';
	import JsonView from './json-view.svelte';
	import { adminApi } from '$lib/admin-client';

	let {
		open = $bindable(false),
		table,
		recordKey
	}: {
		open?: boolean;
		table: string;
		recordKey: unknown;
	} = $props();

	// Re-fetched whenever the dialog opens or the record changes; null while closed
	// or keyless so nothing is requested. The {#await} below owns the three states.
	const record = $derived(
		open && recordKey !== undefined && recordKey !== null
			? adminApi.getRecord(table, recordKey)
			: null
	);
</script>

<Dialog.Root bind:open>
	<Dialog.Content class="sm:max-w-2xl">
		<Dialog.Header>
			<Dialog.Title>Record · <span class="font-mono">{table}</span></Dialog.Title>
			<Dialog.Description>Full record including normally-hidden fields.</Dialog.Description>
		</Dialog.Header>
		{#if record}
			{#await record}
				<p class="text-sm text-muted-foreground">Loading…</p>
			{:then data}
				<JsonView value={data} max={480} />
			{:catch e}
				<p class="text-sm text-destructive">{e instanceof Error ? e.message : 'Failed to load.'}</p>
			{/await}
		{/if}
	</Dialog.Content>
</Dialog.Root>
