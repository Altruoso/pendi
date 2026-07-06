<script lang="ts">
	import * as Dialog from '@pendi/ui/dialog';
	import * as Select from '@pendi/ui/select';
	import { Label } from '@pendi/ui/label';
	import { adminApi } from '$lib/admin-client';
	import { refHref } from '$lib/refs';
	import type { ColumnDef, ListParams, Row } from '$lib/types';
	import DataTable from '$lib/components/data-table.svelte';
	import JsonView from '$lib/components/json-view.svelte';

	// The API returns the log newest-first only — no server sort.
	const columns: ColumnDef[] = [
		{ key: 'at', label: 'When', type: 'datetime', sortable: false },
		{ key: 'adminEmail', label: 'Admin', sortable: false },
		{ key: 'action', label: 'Action', type: 'badge', sortable: false },
		{ key: 'entity', label: 'Table', sortable: false },
		{ key: 'recordId', label: 'Record', type: 'id', sortable: false }
	];

	const ACTIONS = ['create', 'update', 'delete'];

	let entity = $state('');
	let action = $state('');
	// Entities actually present come from the registry meta, plus the synthetic
	// ones the services write (config/subscription/access_code already exist as
	// tables; 'user'/'session' too) — meta covers everything the log names.
	let entities = $state<string[]>([]);
	$effect(() => {
		void adminApi.meta().then((m) => (entities = m.map((r) => r.table).sort()));
	});

	const reloadKey = $derived(`${entity}|${action}`);
	const load = (p: ListParams) =>
		adminApi.audit({
			page: p.page,
			pageSize: p.pageSize,
			q: p.q,
			entity: entity || undefined,
			action: action || undefined
		});

	let open = $state(false);
	let sel = $state<Row | null>(null);
	function onView(row: Row) {
		sel = row;
		open = true;
	}
	// "Open record" — recordId is stored as `<table>:<id>`; strip the prefix.
	const selHref = $derived.by(() => {
		const rid = String(sel?.recordId ?? '');
		const table = String(sel?.entity ?? '');
		if (!rid || !table) return undefined;
		const bare = rid.startsWith(`${table}:`) ? rid.slice(table.length + 1) : rid;
		return refHref(table, bare);
	});
</script>

<div class="space-y-4">
	<div>
		<h1 class="text-xl font-semibold">Audit log</h1>
		<p class="text-sm text-muted-foreground">Every admin mutation, newest first.</p>
	</div>

	<div class="flex flex-wrap items-end gap-2">
		<div class="space-y-1">
			<Label class="text-xs text-muted-foreground">Table</Label>
			<Select.Root
				type="single"
				value={entity || 'all'}
				onValueChange={(v) => (entity = v === 'all' ? '' : v)}
			>
				<Select.Trigger class="h-9 w-48 font-mono text-xs">{entity || 'All tables'}</Select.Trigger>
				<Select.Content class="max-h-72">
					<Select.Item value="all" label="All tables" />
					{#each entities as e (e)}
						<Select.Item value={e} label={e} />
					{/each}
				</Select.Content>
			</Select.Root>
		</div>
		<div class="space-y-1">
			<Label class="text-xs text-muted-foreground">Action</Label>
			<Select.Root
				type="single"
				value={action || 'all'}
				onValueChange={(v) => (action = v === 'all' ? '' : v)}
			>
				<Select.Trigger class="h-9 w-32 capitalize">{action || 'All actions'}</Select.Trigger>
				<Select.Content>
					<Select.Item value="all" label="All actions" />
					{#each ACTIONS as a (a)}
						<Select.Item value={a} label={a} />
					{/each}
				</Select.Content>
			</Select.Root>
		</div>
	</div>

	{#key reloadKey}
		<DataTable
			{columns}
			{load}
			searchable
			searchPlaceholder="Search by record id…"
			resolveUsersCols={false}
			{onView}
		/>
	{/key}
</div>

<Dialog.Root bind:open>
	<Dialog.Content class="sm:max-w-2xl">
		<Dialog.Header>
			<Dialog.Title>
				<span class="capitalize">{sel?.action}</span> · <span class="font-mono">{sel?.entity}</span>
			</Dialog.Title>
			<Dialog.Description class="font-mono">
				{sel?.recordId}
				{#if selHref}
					· <a href={selHref} class="text-primary hover:underline">Open record</a>
				{/if}
			</Dialog.Description>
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
