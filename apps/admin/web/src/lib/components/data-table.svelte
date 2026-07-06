<script lang="ts">
	import * as Table from '@pendi/ui/table';
	import { Badge } from '@pendi/ui/badge';
	import { Button } from '@pendi/ui/button';
	import { Input } from '@pendi/ui/input';
	import {
		ArrowDown,
		ArrowUp,
		Check,
		Eye,
		Pencil,
		Plus,
		RefreshCw,
		Search,
		Trash2,
		X
	} from '@lucide/svelte';
	import { goto } from '$app/navigation';
	import { adminApi } from '$lib/admin-client';
	import { fmtDate, cellText, truncate } from '$lib/format';
	import { refHref } from '$lib/refs';
	import type { ColumnDef, ListParams, ListResult, ResourceCaps, Row } from '$lib/types';
	import Paginator from './paginator.svelte';

	let {
		columns,
		load,
		searchable = false,
		searchPlaceholder = 'Search…',
		caps,
		userId,
		defaultSort,
		pageSize = 25,
		rowHref,
		resolveUsersCols = true,
		onView,
		onEdit,
		onDelete,
		onCreate,
		reloadKey,
		initialSearch = '',
		onSearchChange
	}: {
		columns: ColumnDef[];
		load: (params: ListParams) => Promise<ListResult>;
		searchable?: boolean;
		searchPlaceholder?: string;
		caps?: ResourceCaps;
		userId?: string;
		defaultSort?: { field: string; dir: 'asc' | 'desc' };
		pageSize?: number;
		rowHref?: (row: Row) => string | undefined;
		resolveUsersCols?: boolean;
		onView?: (row: Row) => void;
		onEdit?: (row: Row) => void;
		onDelete?: (row: Row) => void;
		onCreate?: () => void;
		reloadKey?: unknown;
		/** Seeds the search box once (URL-driven `?q=`). */
		initialSearch?: string;
		/** Fired from the search debounce so pages can mirror `q` into the URL. */
		onSearchChange?: (q: string) => void;
	} = $props();

	let page = $state(1);
	// Seeds once by design (URL-driven q on mount):
	// svelte-ignore state_referenced_locally
	let searchInput = $state(initialSearch);
	// svelte-ignore state_referenced_locally
	let q = $state(initialSearch);
	// User-chosen sort overrides the resource default once a header is clicked.
	let userSortField = $state<string | null>(null);
	let userSortDir = $state<'asc' | 'desc' | null>(null);
	const sortField = $derived(userSortField ?? defaultSort?.field ?? '');
	const sortDir = $derived(userSortDir ?? defaultSort?.dir ?? 'desc');
	let loading = $state(false);
	let error = $state<string | null>(null);
	let result = $state<ListResult | null>(null);
	let userMap = $state<Record<string, { email: string; name: string }>>({});

	const hasActions = $derived(
		Boolean(onView || (onEdit && caps?.update) || (onDelete && caps?.delete))
	);

	// Debounced search → resets to page 1.
	let searchTimer: ReturnType<typeof setTimeout> | undefined;
	$effect(() => {
		const v = searchInput;
		clearTimeout(searchTimer);
		searchTimer = setTimeout(() => {
			if (v !== q) {
				q = v;
				page = 1;
				onSearchChange?.(v);
			}
		}, 300);
		return () => clearTimeout(searchTimer);
	});

	// Reload whenever a query input changes (server-side pagination/sort/search).
	$effect(() => {
		void page;
		void q;
		void sortField;
		void sortDir;
		void userId;
		void reloadKey;
		void reload();
	});

	async function reload() {
		loading = true;
		error = null;
		try {
			const res = await load({
				page,
				pageSize,
				sort: sortField || undefined,
				dir: sortField ? sortDir : undefined,
				q: q || undefined,
				userId
			});
			result = res;
			if (resolveUsersCols) await resolveUsers(res.rows);
		} catch (e) {
			error = (e as Error).message;
			result = null;
		} finally {
			loading = false;
		}
	}

	async function resolveUsers(rows: Row[]) {
		const userCols = columns.filter((c) => c.type === 'user').map((c) => c.key);
		if (!userCols.length) return;
		const ids: string[] = [];
		const seen: Record<string, true> = {};
		for (const r of rows)
			for (const c of userCols) {
				const v = r[c];
				if (typeof v === 'string' && v && !userMap[v] && !seen[v]) {
					seen[v] = true;
					ids.push(v);
				}
			}
		if (!ids.length) return;
		try {
			const m = await adminApi.resolveUsers(ids);
			userMap = { ...userMap, ...m };
		} catch {
			/* leave raw ids */
		}
	}

	function toggleSort(key: string) {
		if (sortField === key) userSortDir = sortDir === 'asc' ? 'desc' : 'asc';
		else {
			userSortField = key;
			userSortDir = 'asc';
		}
		page = 1;
	}

	function userHref(v: unknown): string | undefined {
		return typeof v === 'string' && v ? `/users/${encodeURIComponent(v)}` : undefined;
	}
	function userLabel(v: unknown): string {
		if (typeof v !== 'string' || !v) return '—';
		return userMap[v]?.email || truncate(v, 14);
	}

	function rowClick(row: Row) {
		const href = rowHref?.(row);
		if (href) void goto(href);
	}
</script>

<div class="space-y-3">
	<div class="flex items-center gap-2">
		{#if searchable}
			<div class="relative max-w-xs flex-1">
				<Search
					class="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
				/>
				<Input bind:value={searchInput} placeholder={searchPlaceholder} class="pl-8" />
			</div>
		{/if}
		<div class="ml-auto flex items-center gap-2">
			{#if onCreate && caps?.create}
				<Button size="sm" onclick={() => onCreate()}><Plus /> New</Button>
			{/if}
			<Button variant="outline" size="icon-sm" aria-label="Refresh" onclick={() => reload()}>
				<RefreshCw class={loading ? 'animate-spin' : ''} />
			</Button>
		</div>
	</div>

	<div class="overflow-hidden rounded-xl ring-1 ring-border">
		<Table.Root>
			<Table.Header>
				<Table.Row class="bg-muted/40">
					{#each columns as col (col.key)}
						<Table.Head>
							{#if col.sortable === false}
								<span class="-mx-1 px-1">{col.label}</span>
							{:else}
								<button
									type="button"
									class="-mx-1 inline-flex items-center gap-1 rounded px-1 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
									aria-label={`Sort by ${col.label}`}
									onclick={() => toggleSort(col.key)}
								>
									{col.label}
									{#if sortField === col.key}
										{#if sortDir === 'asc'}<ArrowUp class="size-3" />{:else}<ArrowDown
												class="size-3"
											/>{/if}
									{/if}
								</button>
							{/if}
						</Table.Head>
					{/each}
					{#if hasActions}<Table.Head class="w-1 text-right">Actions</Table.Head>{/if}
				</Table.Row>
			</Table.Header>
			<Table.Body>
				{#if loading && !result}
					{#each Array(6) as _, i (i)}
						<Table.Row>
							{#each columns as col, j (col.key)}
								<Table.Cell>
									<!-- Varied widths so the shimmer reads as rows, not stripes. -->
									<div
										class="h-4 animate-pulse rounded bg-muted"
										style="width: {[5, 3, 4, 2.5, 3.5][(i + j) % 5]}rem"
									></div>
								</Table.Cell>
							{/each}
							{#if hasActions}<Table.Cell></Table.Cell>{/if}
						</Table.Row>
					{/each}
				{:else if error}
					<Table.Row>
						<Table.Cell colspan={columns.length + (hasActions ? 1 : 0)}>
							<div class="space-y-2 py-6 text-center">
								<p class="text-sm text-destructive">{error}</p>
								<Button variant="outline" size="sm" onclick={() => reload()}>Try again</Button>
							</div>
						</Table.Cell>
					</Table.Row>
				{:else if !result || result.rows.length === 0}
					<Table.Row>
						<Table.Cell colspan={columns.length + (hasActions ? 1 : 0)}>
							<p class="py-10 text-center text-sm text-muted-foreground">
								{q ? `Nothing matches “${q}”.` : 'Nothing here yet.'}
							</p>
						</Table.Cell>
					</Table.Row>
				{:else}
					{#each result.rows as row, i (row.id ?? i)}
						<Table.Row
							class={rowHref ? 'cursor-pointer' : ''}
							onclick={rowHref ? () => rowClick(row) : undefined}
						>
							{#each columns as col (col.key)}
								{@const v = row[col.key]}
								<Table.Cell>
									{#if col.type === 'user'}
										{#if userHref(v)}
											<a
												class="text-primary hover:underline"
												href={userHref(v)}
												onclick={(e) => e.stopPropagation()}>{userLabel(v)}</a
											>
										{:else}—{/if}
									{:else if col.type === 'ref'}
										{#if refHref(col.ref, v)}
											<a
												class="font-mono text-xs text-primary hover:underline"
												href={refHref(col.ref, v)}
												onclick={(e) => e.stopPropagation()}
												>{truncate(typeof v === 'string' ? v : JSON.stringify(v), 18)}</a
											>
										{:else}<span class="text-muted-foreground">—</span>{/if}
									{:else if col.type === 'boolean'}
										{#if v}<Check class="size-4 text-primary" />{:else}<X
												class="size-4 text-muted-foreground"
											/>{/if}
									{:else if col.type === 'badge'}
										{#if v != null && v !== ''}<Badge variant="secondary">{String(v)}</Badge
											>{:else}—{/if}
									{:else if col.type === 'badges'}
										{#if Array.isArray(v) && v.length}
											<span class="flex flex-wrap gap-1">
												{#each v as b (b)}<Badge variant="secondary">{String(b)}</Badge>{/each}
											</span>
										{:else}<span class="text-muted-foreground">—</span>{/if}
									{:else if col.type === 'datetime'}
										<span class="text-muted-foreground tabular-nums">{fmtDate(v)}</span>
									{:else if col.type === 'id'}
										<span class="font-mono text-xs">{truncate(String(v ?? '—'), 18)}</span>
									{:else}
										<span title={cellText(v)}>{truncate(cellText(v), 48)}</span>
									{/if}
								</Table.Cell>
							{/each}
							{#if hasActions}
								<Table.Cell class="text-right">
									<div
										class="flex justify-end gap-1"
										role="presentation"
										onclick={(e) => e.stopPropagation()}
									>
										{#if onView}
											<Button
												variant="ghost"
												size="icon-sm"
												aria-label="View"
												onclick={() => onView(row)}
											>
												<Eye />
											</Button>
										{/if}
										{#if onEdit && caps?.update}
											<Button
												variant="ghost"
												size="icon-sm"
												aria-label="Edit"
												onclick={() => onEdit(row)}
											>
												<Pencil />
											</Button>
										{/if}
										{#if onDelete && caps?.delete}
											<Button
												variant="ghost"
												size="icon-sm"
												aria-label="Delete"
												class="text-destructive"
												onclick={() => onDelete(row)}
											>
												<Trash2 />
											</Button>
										{/if}
									</div>
								</Table.Cell>
							{/if}
						</Table.Row>
					{/each}
				{/if}
			</Table.Body>
		</Table.Root>
	</div>

	{#if result && result.total > 0}
		<Paginator
			page={result.page}
			pageCount={result.pageCount}
			total={result.total}
			pageSize={result.pageSize}
			onPage={(p) => (page = p)}
		/>
	{/if}
</div>
