<script lang="ts">
	import { toast } from 'svelte-sonner';
	import DataTable from './data-table.svelte';
	import RecordView from './record-view.svelte';
	import RecordEditor from './editors/record-editor.svelte';
	import CircleEditor from './editors/circle-editor.svelte';
	import ConfirmDialog from './confirm-dialog.svelte';
	import { adminApi } from '$lib/admin-client';
	import type { ColumnDef, ListParams, ResourceCaps, Row } from '$lib/types';

	let {
		table,
		columns,
		caps,
		searchable = false,
		searchPlaceholder = 'Search…',
		defaultSort,
		userId,
		filterField,
		filterValue,
		editorKind = 'generic',
		resolveUsersCols = true,
		rowHref,
		openKey = undefined
	}: {
		table: string;
		columns: ColumnDef[];
		caps: ResourceCaps;
		searchable?: boolean;
		searchPlaceholder?: string;
		defaultSort?: { field: string; dir: 'asc' | 'desc' };
		userId?: string;
		filterField?: string;
		filterValue?: string;
		editorKind?: 'generic' | 'circle';
		resolveUsersCols?: boolean;
		rowHref?: (row: Row) => string | undefined;
		/** When set, opens this record's view dialog on mount (?open= deep links). */
		openKey?: unknown;
	} = $props();

	let reloadKey = $state(0);
	// Opens once on mount by design (?open= deep links):
	// svelte-ignore state_referenced_locally
	let viewOpen = $state(openKey != null);
	// svelte-ignore state_referenced_locally
	let viewKey = $state<unknown>(openKey ?? null);
	let editOpen = $state(false);
	let editRecord = $state<Row | null>(null);
	let delOpen = $state(false);
	let delRow = $state<Row | null>(null);
	let deleting = $state(false);

	const load = (p: ListParams) => adminApi.list(table, { ...p, filterField, filterValue });

	function onView(row: Row) {
		viewKey = row._key;
		viewOpen = true;
	}
	function onCreate() {
		editRecord = null;
		editOpen = true;
	}
	function onEdit(row: Row) {
		editRecord = row;
		editOpen = true;
	}
	function onDelete(row: Row) {
		delRow = row;
		delOpen = true;
	}
	function saved() {
		reloadKey += 1;
	}

	async function confirmDelete() {
		if (!delRow) return;
		deleting = true;
		try {
			await adminApi.deleteRecord(table, delRow._key);
			delOpen = false;
			reloadKey += 1;
			toast.success('Record deleted');
		} catch (e) {
			toast.error((e as Error).message);
		} finally {
			deleting = false;
		}
	}
</script>

<DataTable
	{columns}
	{load}
	{caps}
	{searchable}
	{searchPlaceholder}
	{defaultSort}
	{userId}
	{resolveUsersCols}
	{reloadKey}
	{rowHref}
	{onView}
	onEdit={caps.update ? onEdit : undefined}
	onDelete={caps.delete ? onDelete : undefined}
	onCreate={caps.create ? onCreate : undefined}
/>

<RecordView bind:open={viewOpen} {table} recordKey={viewKey} />

{#if editorKind === 'circle'}
	<CircleEditor bind:open={editOpen} record={editRecord} onSaved={saved} />
{:else}
	<RecordEditor bind:open={editOpen} {table} record={editRecord} onSaved={saved} />
{/if}

<ConfirmDialog
	bind:open={delOpen}
	title="Delete record?"
	description={`This permanently deletes the ${table} record and cannot be undone.`}
	confirmLabel="Delete"
	destructive
	loading={deleting}
	onConfirm={confirmDelete}
/>
