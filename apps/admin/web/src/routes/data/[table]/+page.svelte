<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { ArrowLeft } from '@lucide/svelte';
	import { adminApi } from '$lib/admin-client';
	import type { ResourceMeta } from '$lib/types';
	import ResourceExplorer from '$lib/components/resource-explorer.svelte';

	const table = $derived(page.params.table);

	let meta = $state<ResourceMeta[]>([]);
	let error = $state<string | null>(null);
	let loading = $state(true);

	onMount(async () => {
		try {
			meta = await adminApi.meta();
		} catch (e) {
			error = (e as Error).message;
		} finally {
			loading = false;
		}
	});

	const m = $derived(meta.find((x) => x.table === table));
</script>

<div class="space-y-4">
	<a
		href="/data"
		class="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
	>
		<ArrowLeft class="size-4" /> Data
	</a>

	{#if loading}
		<p class="text-sm text-muted-foreground">Loading…</p>
	{:else if error}
		<p class="text-sm text-destructive">{error}</p>
	{:else if !m}
		<p class="text-sm text-muted-foreground">Unknown resource “{table}”.</p>
	{:else}
		<div>
			<h1 class="text-xl font-semibold">{m.label}</h1>
			<p class="font-mono text-xs text-muted-foreground">{m.table}</p>
		</div>
		{#key m.table}
			<ResourceExplorer
				table={m.table}
				columns={m.columns}
				caps={m.caps}
				searchable={m.searchable}
				searchPlaceholder="Search {m.label.toLowerCase()}…"
				defaultSort={m.defaultSort}
			/>
		{/key}
	{/if}
</div>
