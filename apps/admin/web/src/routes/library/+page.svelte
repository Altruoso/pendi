<script lang="ts">
	import ResourceExplorer from '$lib/components/resource-explorer.svelte';
	import type { ColumnDef } from '$lib/types';

	// Custom emoji / stickers / gifs / media / trees. Users own their rows;
	// `scope: global` rows are the instance-wide catalog every account sees —
	// edit a row's scope to promote/demote it, delete to moderate an emote.
	const columns: ColumnDef[] = [
		{ key: 'user', label: 'Owner', type: 'user' },
		{ key: 'kind', label: 'Kind', type: 'badge' },
		{ key: 'scope', label: 'Scope', type: 'badge' },
		{ key: 'shortcode', label: 'Shortcode' },
		{ key: 'source', label: 'Source', type: 'badge' },
		{ key: 'mimeType', label: 'Type' },
		{ key: 'createdAt', label: 'Created', type: 'datetime' }
	];
</script>

<div class="space-y-4">
	<div>
		<h1 class="text-xl font-semibold">Library</h1>
		<p class="text-sm text-muted-foreground">
			Custom emoji, stickers, gifs, media, and trees. Filter the global catalog with scope=global;
			deleting a row moderates the emote everywhere it's used.
		</p>
	</div>

	<ResourceExplorer
		table="library_item"
		{columns}
		caps={{ create: false, update: true, delete: true }}
		searchable
		searchPlaceholder="Search shortcodes…"
		defaultSort={{ field: 'createdAt', dir: 'desc' }}
	/>
</div>
