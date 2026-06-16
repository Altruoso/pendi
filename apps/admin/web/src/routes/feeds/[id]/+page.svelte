<script lang="ts">
	import { page } from '$app/state';
	import { ArrowLeft } from '@lucide/svelte';
	import { adminApi } from '$lib/admin-client';
	import { fmtDate } from '$lib/format';
	import type { ResourceMeta, Row } from '$lib/types';
	import ResourceExplorer from '$lib/components/resource-explorer.svelte';

	const id = $derived(page.params.id);

	let feed = $state<Row | null>(null);
	let meta = $state<ResourceMeta[]>([]);
	let error = $state<string | null>(null);
	let loading = $state(true);

	async function reload() {
		loading = true;
		error = null;
		try {
			const [f, m] = await Promise.all([
				adminApi.getRecord('feed', id),
				meta.length ? Promise.resolve(meta) : adminApi.meta()
			]);
			feed = f;
			meta = m;
		} catch (e) {
			error = (e as Error).message;
		} finally {
			loading = false;
		}
	}

	$effect(() => {
		void id;
		void reload();
	});

	const itemMeta = $derived(meta.find((m) => m.table === 'feed_item'));
</script>

<div class="space-y-5">
	<a
		href="/feeds"
		class="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
	>
		<ArrowLeft class="size-4" /> Feeds
	</a>

	{#if loading && !feed}
		<p class="text-sm text-muted-foreground">Loading…</p>
	{:else if error}
		<p class="text-sm text-destructive">{error}</p>
	{:else if feed}
		<div class="rounded-xl bg-card p-5 ring-1 ring-border">
			<h1 class="text-xl font-semibold">{feed.title || 'Feed'}</h1>
			<a
				class="text-sm break-all text-primary hover:underline"
				href={String(feed.url)}
				target="_blank"
				rel="noreferrer"
			>
				{feed.url}
			</a>
			<div class="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
				<span>Last polled {fmtDate(feed.lastPolledAt)}</span>
				{#if feed.lastError}<span class="text-destructive">Error: {feed.lastError}</span>{/if}
			</div>
		</div>

		{#if itemMeta}
			<section class="space-y-2">
				<h2 class="text-sm font-semibold">Items</h2>
				<ResourceExplorer
					table="feed_item"
					columns={itemMeta.columns}
					caps={itemMeta.caps}
					searchable={itemMeta.searchable}
					defaultSort={itemMeta.defaultSort}
					filterField="feedId"
					filterValue={id}
					resolveUsersCols={false}
				/>
			</section>
		{/if}
	{/if}
</div>
