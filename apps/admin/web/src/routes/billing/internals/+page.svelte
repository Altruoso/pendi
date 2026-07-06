<script lang="ts">
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import * as Tabs from '@pendi/ui/tabs';
	import * as Table from '@pendi/ui/table';
	import { adminApi } from '$lib/admin-client';
	import type { AiUsageOverview, ResourceMeta, SeriesPoint } from '$lib/types';
	import ResourceExplorer from '$lib/components/resource-explorer.svelte';
	import TimeSeries from '$lib/components/charts/time-series.svelte';

	const TAB_VALUES = ['events', 'tombstones', 'ledger', 'usage'] as const;
	type Tab = (typeof TAB_VALUES)[number];
	const urlTab = $derived.by((): Tab => {
		const t = page.url.searchParams.get('tab');
		return (TAB_VALUES as readonly string[]).includes(t ?? '') ? (t as Tab) : 'events';
	});
	function setTab(value: string) {
		const u = new URL(page.url);
		if (value === 'events') u.searchParams.delete('tab');
		else u.searchParams.set('tab', value);
		void goto(`${u.pathname}${u.search}`, { replaceState: true, keepFocus: true, noScroll: true });
	}

	// These inspection tables ride the generic registry browser — the registry
	// already defines their columns, secrecy, and (lack of) mutation caps.
	let meta = $state<ResourceMeta[]>([]);
	const metaOf = (table: string) => meta.find((m) => m.table === table);

	let usage = $state<AiUsageOverview | null>(null);
	let usageError = $state<string | null>(null);
	const usageSeries = $derived<SeriesPoint[]>(
		(usage?.daily ?? []).map((d) => ({ day: d.day, n: d.tokens }))
	);

	$effect(() => {
		void adminApi.meta().then((m) => (meta = m));
		void adminApi
			.aiUsage(30, 20)
			.then((u) => (usage = u))
			.catch((e) => (usageError = e instanceof Error ? e.message : 'Failed to load usage'));
	});
</script>

<div class="space-y-4">
	<p class="text-sm text-muted-foreground">
		The paywall's machinery: webhook idempotency log, the deletion cancel-retry queue, the
		one-trial-per-identity ledger, and instance-wide token metering. Read-only.
	</p>

	<Tabs.Root value={urlTab} onValueChange={setTab}>
		<Tabs.List>
			<Tabs.Trigger value="events">Webhook events</Tabs.Trigger>
			<Tabs.Trigger value="tombstones">Cancel tombstones</Tabs.Trigger>
			<Tabs.Trigger value="ledger">Trial ledger</Tabs.Trigger>
			<Tabs.Trigger value="usage">AI usage</Tabs.Trigger>
		</Tabs.List>

		<Tabs.Content value="events" class="mt-4">
			{#if metaOf('billing_event')}
				{@const m = metaOf('billing_event')!}
				<ResourceExplorer
					table={m.table}
					columns={m.columns}
					caps={m.caps}
					searchable={m.searchable}
					defaultSort={m.defaultSort}
				/>
			{:else if meta.length === 0}
				<p class="text-sm text-muted-foreground">Loading…</p>
			{/if}
		</Tabs.Content>

		<Tabs.Content value="tombstones" class="mt-4">
			{#if metaOf('billing_cancel_tombstone')}
				{@const m = metaOf('billing_cancel_tombstone')!}
				<ResourceExplorer
					table={m.table}
					columns={m.columns}
					caps={m.caps}
					searchable={m.searchable}
					defaultSort={m.defaultSort}
				/>
			{:else if meta.length === 0}
				<p class="text-sm text-muted-foreground">Loading…</p>
			{/if}
		</Tabs.Content>

		<Tabs.Content value="ledger" class="mt-4">
			{#if metaOf('trial_ledger')}
				{@const m = metaOf('trial_ledger')!}
				<ResourceExplorer
					table={m.table}
					columns={m.columns}
					caps={m.caps}
					searchable={m.searchable}
					searchPlaceholder="Search by email…"
					defaultSort={m.defaultSort}
				/>
			{:else if meta.length === 0}
				<p class="text-sm text-muted-foreground">Loading…</p>
			{/if}
		</Tabs.Content>

		<Tabs.Content value="usage" class="mt-4 space-y-5">
			{#if usageError}
				<p class="text-sm text-destructive">{usageError}</p>
			{:else if usage}
				<div class="rounded-xl bg-card p-4 ring-1 ring-border">
					<TimeSeries
						data={usageSeries}
						label={`Tokens per day (last ${usage.days}d, since ${usage.sinceDay})`}
						height={140}
					/>
				</div>

				<div class="space-y-2">
					<h3 class="text-sm font-semibold">Top consumers</h3>
					<div class="overflow-hidden rounded-xl ring-1 ring-border">
						<Table.Root>
							<Table.Header>
								<Table.Row class="bg-muted/40">
									<Table.Head>User</Table.Head>
									<Table.Head class="text-right">Tokens ({usage.days}d)</Table.Head>
									<Table.Head class="text-right">Share</Table.Head>
								</Table.Row>
							</Table.Header>
							<Table.Body>
								{#each usage.topUsers as t (t.user)}
									<Table.Row>
										<Table.Cell>
											<a
												class="text-primary hover:underline"
												href={`/users/${encodeURIComponent(t.user)}?tab=billing`}
											>
												{t.email || t.name || t.user}
											</a>
										</Table.Cell>
										<Table.Cell class="text-right tabular-nums"
											>{t.tokens.toLocaleString()}</Table.Cell
										>
										<Table.Cell class="text-right text-muted-foreground tabular-nums">
											{usage.totalTokens > 0
												? `${((t.tokens / usage.totalTokens) * 100).toFixed(1)}%`
												: '—'}
										</Table.Cell>
									</Table.Row>
								{/each}
								{#if usage.topUsers.length === 0}
									<Table.Row>
										<Table.Cell colspan={3} class="py-6 text-center text-sm text-muted-foreground">
											No AI usage recorded in this window.
										</Table.Cell>
									</Table.Row>
								{/if}
							</Table.Body>
						</Table.Root>
					</div>
				</div>
			{:else}
				<p class="text-sm text-muted-foreground">Loading…</p>
			{/if}
		</Tabs.Content>
	</Tabs.Root>
</div>
