<script lang="ts">
	import * as Dialog from '@pendi/ui/dialog';
	import { adminApi } from '$lib/admin-client';
	import type { ColumnDef, ListParams, Row } from '$lib/types';
	import DataTable from '$lib/components/data-table.svelte';
	import JsonView from '$lib/components/json-view.svelte';

	const columns: ColumnDef[] = [
		{ key: 'at', label: 'When', type: 'datetime' },
		{ key: 'adminEmail', label: 'Admin' },
		{ key: 'action', label: 'Action', type: 'badge' },
		{ key: 'entity', label: 'Table' },
		{ key: 'recordId', label: 'Record', type: 'id' }
	];

	const load = (p: ListParams) => adminApi.audit({ page: p.page, pageSize: p.pageSize });

	let open = $state(false);
	let sel = $state<Row | null>(null);
	function onView(row: Row) {
		sel = row;
		open = true;
	}
</script>

<div class="space-y-4">
	<div>
		<h1 class="text-xl font-semibold">Audit log</h1>
		<p class="text-sm text-muted-foreground">Every admin mutation, newest first.</p>
	</div>

	<DataTable {columns} {load} resolveUsersCols={false} {onView} />
</div>

<Dialog.Root bind:open>
	<Dialog.Content class="sm:max-w-2xl">
		<Dialog.Header>
			<Dialog.Title>
				<span class="capitalize">{sel?.action}</span> · <span class="font-mono">{sel?.entity}</span>
			</Dialog.Title>
			<Dialog.Description class="font-mono">{sel?.recordId}</Dialog.Description>
		</Dialog.Header>
		<div class="space-y-3">
			<div>
				<p class="mb-1 text-xs font-medium text-muted-foreground">Before</p>
				<JsonView value={sel?.before ?? null} max={220} />
			</div>
			<div>
				<p class="mb-1 text-xs font-medium text-muted-foreground">After</p>
				<JsonView value={sel?.after ?? null} max={220} />
			</div>
		</div>
	</Dialog.Content>
</Dialog.Root>
