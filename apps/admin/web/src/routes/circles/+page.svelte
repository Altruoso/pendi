<script lang="ts">
	import ResourceExplorer from '$lib/components/resource-explorer.svelte';
	import type { ColumnDef, Row } from '$lib/types';

	const columns: ColumnDef[] = [
		{ key: 'owner', label: 'Owner', type: 'user' },
		{ key: 'name', label: 'Name' },
		{ key: 'emoji', label: 'Emoji' },
		{ key: 'createdAt', label: 'Created', type: 'datetime' }
	];
</script>

<div class="space-y-4">
	<div>
		<h1 class="text-xl font-semibold">Circles</h1>
		<p class="text-sm text-muted-foreground">
			Open a circle for its members, hangouts, and invites.
		</p>
	</div>

	<ResourceExplorer
		table="circle"
		{columns}
		caps={{ create: true, update: true, delete: true }}
		searchable
		searchPlaceholder="Search circles…"
		defaultSort={{ field: 'createdAt', dir: 'desc' }}
		editorKind="circle"
		rowHref={(r: Row) => `/circles/${encodeURIComponent(String(r._key))}`}
	/>
</div>
