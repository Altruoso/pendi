<script lang="ts">
	import ResourceExplorer from '$lib/components/resource-explorer.svelte';
	import type { ColumnDef, Row } from '$lib/types';

	const columns: ColumnDef[] = [
		{ key: 'title', label: 'Title' },
		{ key: 'url', label: 'URL' },
		{ key: 'lastPolledAt', label: 'Last polled', type: 'datetime' },
		{ key: 'lastError', label: 'Last error' }
	];
</script>

<div class="space-y-4">
	<div>
		<h1 class="text-xl font-semibold">Feeds</h1>
		<p class="text-sm text-muted-foreground">
			Global RSS feeds. Rows with a “last error” are failing to poll — open one for its items.
		</p>
	</div>

	<ResourceExplorer
		table="feed"
		{columns}
		caps={{ create: true, update: true, delete: true }}
		searchable
		searchPlaceholder="Search title or URL…"
		defaultSort={{ field: 'title', dir: 'asc' }}
		resolveUsersCols={false}
		rowHref={(r: Row) => `/feeds/${encodeURIComponent(String(r._key))}`}
	/>
</div>
