<script lang="ts">
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { Label } from '@pendi/ui/label';
	import * as Select from '@pendi/ui/select';
	import { TriangleAlert } from '@lucide/svelte';
	import { adminApi } from '$lib/admin-client';
	import { live } from '$lib/live.svelte';
	import type {
		ColumnDef,
		ListParams,
		Row,
		SubSource,
		SubStatus,
		SubTier,
		SubscriptionRow
	} from '$lib/types';
	import DataTable from '$lib/components/data-table.svelte';

	const TIERS: SubTier[] = ['free', 'trial', 'paid', 'comp'];
	const STATUSES: SubStatus[] = [
		'trialing',
		'active',
		'grace',
		'paused',
		'refunded',
		'disputed',
		'canceled',
		'expired'
	];
	// Friendly labels so the selected trigger matches the dropdown option copy.
	const SOURCE_LABELS: Record<SubSource, string> = {
		dodo: 'dodo (web)',
		rc: 'rc (stores)',
		comp: 'comp'
	};
	// Filters live in the URL so roster views are shareable deep links.
	let tier = $state((page.url.searchParams.get('tier') ?? '') as SubTier | '');
	let status = $state((page.url.searchParams.get('status') ?? '') as SubStatus | '');
	let source = $state((page.url.searchParams.get('source') ?? '') as SubSource | '');
	let flag = $state(
		(page.url.searchParams.get('flag') === 'duplicate' ? 'duplicate' : '') as 'duplicate' | ''
	);
	// Re-read on filter-driven remounts so the typed query survives via the URL.
	const initialQ = $derived(page.url.searchParams.get('q') ?? '');

	function syncUrl(q?: string) {
		const u = new URL(page.url);
		const set = (k: string, v: string) => (v ? u.searchParams.set(k, v) : u.searchParams.delete(k));
		set('tier', tier);
		set('status', status);
		set('source', source);
		set('flag', flag);
		if (q !== undefined) set('q', q);
		void goto(`${u.pathname}${u.search}`, { replaceState: true, keepFocus: true, noScroll: true });
	}

	const reloadKey = $derived(`${tier}|${status}|${source}|${flag}`);

	const columns: ColumnDef[] = [
		{ key: 'holderId', label: 'User', type: 'user', sortable: false },
		{ key: 'tier', label: 'Tier', type: 'badge' },
		{ key: 'statusLabel', label: 'Status', type: 'badge', sortable: false },
		{ key: 'sourceLabel', label: 'Source', type: 'badge', sortable: false },
		{ key: 'aiEntitled', label: 'AI', type: 'boolean', sortable: false },
		{ key: 'periodEnd', label: 'Period end', type: 'datetime', sortable: false },
		{ key: 'updatedAt', label: 'Updated', type: 'datetime' }
	];

	function periodEndOf(r: SubscriptionRow): string | undefined {
		const dodo = r.dodo as { currentPeriodEnd?: string; expiresAt?: string } | undefined;
		const rc = r.rc as { expiresAt?: string } | undefined;
		const comp = r.comp as { expiresAt?: string } | undefined;
		switch (r.summary.activeSource) {
			case 'dodo':
				return dodo?.currentPeriodEnd ?? dodo?.expiresAt;
			case 'rc':
				return rc?.expiresAt;
			case 'comp':
				return comp?.expiresAt;
			default:
				return undefined;
		}
	}

	const load = async (p: ListParams) => {
		const res = await adminApi.listSubscriptions({
			page: p.page,
			pageSize: p.pageSize,
			q: p.q,
			sort: p.sort,
			dir: p.dir,
			tier,
			status,
			source,
			flag
		});
		return {
			...res,
			rows: res.rows.map((r) => ({
				...r,
				holderId: r.id,
				statusLabel: r.summary.displayStatus ?? '',
				sourceLabel: r.summary.activeSource ?? '',
				periodEnd: periodEndOf(r)
			}))
		};
	};

	let drifted = $state<SubscriptionRow[]>([]);
	// Surface any rows still drifted after the server's on-read auto-heal. The
	// list endpoint reconciles each drifted row (local recompute) as it builds
	// the page, so this should normally be empty; a lingering row means the live
	// provider state genuinely disagrees and wants a manual Resync.
	async function checkDrift() {
		try {
			const res = await adminApi.listSubscriptions({ pageSize: 200 });
			drifted = res.rows.filter((r) => r.drift);
		} catch {
			drifted = [];
		}
	}
	$effect(() => {
		void live.subscribers; // re-check drift on any live billing change
		void checkDrift();
	});
</script>

<div class="space-y-4">
	<p class="text-sm text-muted-foreground">
		Every account with a subscription record. Search by email, name, or user id; rows open the
		user's billing tab.
	</p>

	{#if drifted.length}
		<div
			class="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs"
		>
			<TriangleAlert class="mt-0.5 size-3.5 shrink-0 text-amber-600" />
			<div>
				<p class="font-medium">
					{drifted.length} record(s) still disagree with their live provider state after auto-reconcile.
					Open the account and use Resync to pull the provider:
				</p>
				<div class="mt-1 flex flex-wrap gap-1.5">
					{#each drifted.slice(0, 8) as d (d.id)}
						<a
							href={`/users/${encodeURIComponent(d.id)}?tab=billing`}
							class="text-primary hover:underline"
						>
							{d.holder.email || d.id}
						</a>
					{/each}
					{#if drifted.length > 8}<span class="text-muted-foreground"
							>+{drifted.length - 8} more</span
						>{/if}
				</div>
			</div>
		</div>
	{/if}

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
			<Label class="text-xs text-muted-foreground">Status</Label>
			<Select.Root
				type="single"
				value={status || 'all'}
				onValueChange={(v) => {
					status = v === 'all' ? '' : (v as SubStatus);
					syncUrl();
				}}
			>
				<Select.Trigger class="h-9 w-36 capitalize">{status || 'All statuses'}</Select.Trigger>
				<Select.Content>
					<Select.Item value="all" label="All statuses" />
					{#each STATUSES as s (s)}
						<Select.Item value={s} label={s} />
					{/each}
				</Select.Content>
			</Select.Root>
		</div>
		<div class="space-y-1">
			<Label class="text-xs text-muted-foreground">Source</Label>
			<Select.Root
				type="single"
				value={source || 'all'}
				onValueChange={(v) => {
					source = v === 'all' ? '' : (v as SubSource);
					syncUrl();
				}}
			>
				<Select.Trigger class="h-9 w-32">
					{source ? SOURCE_LABELS[source] : 'All sources'}
				</Select.Trigger>
				<Select.Content>
					<Select.Item value="all" label="All sources" />
					<Select.Item value="dodo" label="dodo (web)" />
					<Select.Item value="rc" label="rc (stores)" />
					<Select.Item value="comp" label="comp" />
				</Select.Content>
			</Select.Root>
		</div>
		<div class="space-y-1">
			<Label class="text-xs text-muted-foreground">Flag</Label>
			<Select.Root
				type="single"
				value={flag || 'all'}
				onValueChange={(v) => {
					flag = v === 'duplicate' ? 'duplicate' : '';
					syncUrl();
				}}
			>
				<Select.Trigger class="h-9 w-40">
					{flag === 'duplicate' ? 'Duplicate billing' : 'All'}
				</Select.Trigger>
				<Select.Content>
					<Select.Item value="all" label="All" />
					<Select.Item value="duplicate" label="Duplicate billing" />
				</Select.Content>
			</Select.Root>
		</div>
	</div>

	{#key reloadKey}
		<DataTable
			{columns}
			{load}
			reloadKey={live.subscribers}
			searchable
			searchPlaceholder="Search email, name, or user id…"
			defaultSort={{ field: 'updatedAt', dir: 'desc' }}
			resolveUsersCols
			initialSearch={initialQ}
			onSearchChange={(q) => syncUrl(q)}
			rowHref={(row: Row) => `/users/${encodeURIComponent(String(row.id))}?tab=billing`}
		/>
	{/key}
</div>
