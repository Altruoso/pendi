<script lang="ts">
	import { page } from '$app/state';
	import { ArrowLeft } from '@lucide/svelte';
	import { adminApi } from '$lib/admin-client';
	import ResourceExplorer from '$lib/components/resource-explorer.svelte';

	const table = $derived(page.params.table);
	// Fetched once; the resolved list is re-searched per `table` below (the route
	// param can change without remounting this page).
	const metaPromise = adminApi.meta();

	// `?open=<json key>` deep-links straight into one record's view dialog
	// (how ref-column links land on tables without a dedicated route).
	const openKey = $derived.by(() => {
		const raw = page.url.searchParams.get('open');
		if (!raw) return undefined;
		try {
			return JSON.parse(raw) as unknown;
		} catch {
			return raw;
		}
	});
	// Exact-match column filter deep links (e.g. ?filterField=status&filterValue=pending).
	const filterField = $derived(page.url.searchParams.get('filterField') ?? undefined);
	const filterValue = $derived(page.url.searchParams.get('filterValue') ?? undefined);
</script>

<div class="space-y-4">
	<a
		href="/data"
		class="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
	>
		<ArrowLeft class="size-4" /> Data
	</a>

	{#await metaPromise}
		<p class="text-sm text-muted-foreground">Loading…</p>
	{:then meta}
		{@const m = meta.find((x) => x.table === table)}
		{#if !m}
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
					{filterField}
					{filterValue}
					{openKey}
				/>
			{/key}
		{/if}
	{:catch e}
		<p class="text-sm text-destructive">{e instanceof Error ? e.message : 'Failed to load.'}</p>
	{/await}
</div>
