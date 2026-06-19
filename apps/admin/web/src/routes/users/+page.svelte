<script lang="ts">
	import { adminApi } from '$lib/admin-client';
	import DataTable from '$lib/components/data-table.svelte';
	import type { ColumnDef, ListParams, Row } from '$lib/types';

	const columns: ColumnDef[] = [
		{ key: 'email', label: 'Email' },
		{ key: 'name', label: 'Name' },
		{ key: 'emailVerified', label: 'Verified', type: 'boolean' },
		{ key: 'banned', label: 'Suspended', type: 'boolean' },
		{ key: 'flags', label: 'Flags', type: 'badges' },
		{ key: 'lastSeenAt', label: 'Last seen', type: 'datetime' },
		{ key: 'createdAt', label: 'Joined', type: 'datetime' }
	];

	const load = (p: ListParams) => adminApi.users(p);
</script>

<div class="space-y-4">
	<div>
		<h1 class="text-xl font-semibold">Users</h1>
		<p class="text-sm text-muted-foreground">Every account — open one for the full picture.</p>
	</div>

	<DataTable
		{columns}
		{load}
		searchable
		searchPlaceholder="Search email or name…"
		defaultSort={{ field: 'createdAt', dir: 'desc' }}
		rowHref={(r: Row) => `/users/${r.id}`}
		resolveUsersCols={false}
	/>
</div>
