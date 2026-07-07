<script lang="ts">
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { Label } from '@pendi/ui/label';
	import * as Select from '@pendi/ui/select';
	import { adminApi } from '$lib/admin-client';
	import { live } from '$lib/live.svelte';
	import DataTable from '$lib/components/data-table.svelte';
	import FilterChips from '$lib/components/filter-chips.svelte';
	import type { ColumnDef, ListParams, Row, SubTier, UserListFilter } from '$lib/types';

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

	const TIERS: SubTier[] = ['free', 'trial', 'paid', 'comp'];
	// Friendly labels so the selected trigger matches the dropdown option copy.
	const PROVIDER_LABELS: Record<'dodo' | 'rc', string> = {
		dodo: 'dodo (web)',
		rc: 'rc (stores)'
	};

	// Filters live in the URL so a roster view is a shareable deep link.
	let filter = $state((page.url.searchParams.get('filter') ?? '') as UserListFilter | '');
	let tier = $state((page.url.searchParams.get('tier') ?? '') as SubTier | '');
	let provider = $state((page.url.searchParams.get('provider') ?? '') as 'dodo' | 'rc' | '');
	const initialQ = $derived(page.url.searchParams.get('q') ?? '');

	function syncUrl(q?: string) {
		const u = new URL(page.url);
		const set = (k: string, v: string) => (v ? u.searchParams.set(k, v) : u.searchParams.delete(k));
		set('filter', filter);
		set('tier', tier);
		set('provider', provider);
		if (q !== undefined) set('q', q);
		void goto(`${u.pathname}${u.search}`, { replaceState: true, keepFocus: true, noScroll: true });
	}

	// Any filter change remounts the table so paging + search reset cleanly.
	const reloadKey = $derived(`${filter}|${tier}|${provider}`);

	const load = async (p: ListParams) => {
		const res = await adminApi.users({ ...p, filter, tier, provider });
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

	<div class="flex flex-wrap items-end gap-2">
		<div class="space-y-1">
			<Label class="text-xs text-muted-foreground">Tier</Label>
			<Select.Root
				type="single"
				value={tier || 'all'}
				onValueChange={(v) => {
					tier = v === 'all' ? '' : (v as SubTier);
					syncUrl();
				}}
			>
				<Select.Trigger class="h-9 w-32 capitalize">{tier || 'All tiers'}</Select.Trigger>
				<Select.Content>
					<Select.Item value="all" label="All tiers" />
					{#each TIERS as t (t)}
						<Select.Item value={t} label={t} />
					{/each}
				</Select.Content>
			</Select.Root>
		</div>
		<div class="space-y-1">
			<Label class="text-xs text-muted-foreground">Provider</Label>
			<Select.Root
				type="single"
				value={provider || 'all'}
				onValueChange={(v) => {
					provider = v === 'all' ? '' : (v as 'dodo' | 'rc');
					syncUrl();
				}}
			>
				<Select.Trigger class="h-9 w-32">
					{provider ? PROVIDER_LABELS[provider] : 'All providers'}
				</Select.Trigger>
				<Select.Content>
					<Select.Item value="all" label="All providers" />
					<Select.Item value="dodo" label="dodo (web)" />
					<Select.Item value="rc" label="rc (stores)" />
				</Select.Content>
			</Select.Root>
		</div>
	</div>

	{#key reloadKey}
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
