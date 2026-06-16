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

	let data = $state<unknown>(null);
	let error = $state<string | null>(null);
	let loading = $state(false);

	$effect(() => {
		if (!open || recordKey === undefined || recordKey === null) return;
		loading = true;
		error = null;
		data = null;
		adminApi
			.getRecord(table, recordKey)
			.then((r) => (data = r))
			.catch((e) => (error = (e as Error).message))
			.finally(() => (loading = false));
	});
</script>

<Dialog.Root bind:open>
	<Dialog.Content class="sm:max-w-2xl">
		<Dialog.Header>
			<Dialog.Title>Record · <span class="font-mono">{table}</span></Dialog.Title>
			<Dialog.Description>Full record including normally-hidden fields.</Dialog.Description>
		</Dialog.Header>
		{#if loading}
			<p class="text-sm text-muted-foreground">Loading…</p>
		{:else if error}
			<p class="text-sm text-destructive">{error}</p>
		{:else}
			<JsonView value={data} max={480} />
		{/if}
	</Dialog.Content>
</Dialog.Root>
