<script lang="ts">
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { adminApi } from '$lib/admin-client';
	import { live } from '$lib/live.svelte';
	import DataTable from '$lib/components/data-table.svelte';
	import FilterChips from '$lib/components/filter-chips.svelte';
	import type { ColumnDef, ListParams, Row, UserListFilter } from '$lib/types';

	const columns: ColumnDef[] = [
		{ key: 'email', label: 'Email' },
		{ key: 'name', label: 'Name' },
		{ key: 'providerBadges', label: 'Sign-in', type: 'badges', sortable: false },
		{ key: 'emailVerified', label: 'Verified', type: 'boolean' },
		{ key: 'banned', label: 'Suspended', type: 'boolean', sortable: false },
		{ key: 'flags', label: 'Flags', type: 'badges', sortable: false },
		{ key: 'lastSeenAt', label: 'Last seen', type: 'datetime', sortable: false },
		{ key: 'createdAt', label: 'Joined', type: 'datetime' }
	];

	// The Overview "Needs attention" signals deep-link straight into these.
	const FILTERS: Array<{ value: UserListFilter | ''; label: string }> = [
		{ value: '', label: 'All' },
		{ value: 'unverified', label: 'Unverified' },
		{ value: 'onboarding', label: 'Onboarding incomplete' },
		{ value: 'inactive', label: 'Inactive 30d+' },
		{ value: 'banned', label: 'Suspended' }
	];

	let filter = $state((page.url.searchParams.get('filter') ?? '') as UserListFilter | '');
	const initialQ = $derived(page.url.searchParams.get('q') ?? '');

	function syncUrl(q?: string) {
		const u = new URL(page.url);
		if (filter) u.searchParams.set('filter', filter);
		else u.searchParams.delete('filter');
		if (q !== undefined) {
			if (q) u.searchParams.set('q', q);
			else u.searchParams.delete('q');
		}
		void goto(`${u.pathname}${u.search}`, { replaceState: true, keepFocus: true, noScroll: true });
	}

	const load = async (p: ListParams) => {
		const res = await adminApi.users({ ...p, filter });
		return {
			...res,
			rows: res.rows.map((r) => ({
				...r,
				providerBadges: Array.isArray(r.providers)
					? (r.providers as Array<{ providerId: string }>)
							.map((x) => x.providerId)
							.filter((x) => x !== 'credential')
					: []
			}))
		};
	};
</script>

<div class="space-y-4">
	<div>
		<h1 class="text-xl font-semibold">Users</h1>
		<p class="text-sm text-muted-foreground">Every account. Open one for the full picture.</p>
	</div>

	<FilterChips
		chips={FILTERS}
		active={filter}
		label="Filter users"
		onSelect={(v) => {
			filter = v as UserListFilter | '';
			syncUrl();
		}}
	/>

	{#key filter}
		<DataTable
			{columns}
			{load}
			reloadKey={live.users}
			searchable
			searchPlaceholder="Search email, name, user id, or provider account id…"
			defaultSort={{ field: 'createdAt', dir: 'desc' }}
			rowHref={(r: Row) => `/users/${r.id}`}
			resolveUsersCols={false}
			initialSearch={initialQ}
			onSearchChange={(q) => syncUrl(q)}
		/>
	{/key}
</div>
