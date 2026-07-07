<script lang="ts">
	import { toast } from 'svelte-sonner';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import * as Dialog from '@pendi/ui/dialog';
	import * as Tabs from '@pendi/ui/tabs';
	import { Button } from '@pendi/ui/button';
	import { Checkbox } from '@pendi/ui/checkbox';
	import { Label } from '@pendi/ui/label';
	import { Textarea } from '@pendi/ui/textarea';
	import { adminApi } from '$lib/admin-client';
	import { live } from '$lib/live.svelte';
	import { fmtDate } from '$lib/format';
	import type { ColumnDef, ListParams, ResourceMeta, Row } from '$lib/types';
	import DataTable from '$lib/components/data-table.svelte';
	import FilterChips from '$lib/components/filter-chips.svelte';
	import ResourceExplorer from '$lib/components/resource-explorer.svelte';

	const STATUSES = ['open', 'reviewing', 'resolved', 'dismissed', 'all'] as const;
	let activeStatus = $state<(typeof STATUSES)[number]>('open');
	let reloadNonce = $state(0);

	// Reports | Stories (an ephemeral-media moderation surface), via ?tab=.
	const urlTab = $derived(page.url.searchParams.get('tab') === 'stories' ? 'stories' : 'reports');
	function setTab(value: string) {
		const u = new URL(page.url);
		if (value === 'reports') u.searchParams.delete('tab');
		else u.searchParams.set('tab', value);
		void goto(`${u.pathname}${u.search}`, { replaceState: true, keepFocus: true, noScroll: true });
	}

	let storyMeta = $state<ResourceMeta | undefined>(undefined);
	$effect(() => {
		void adminApi.meta().then((m) => (storyMeta = m.find((r) => r.table === 'story')));
	});

	// The reports API is fixed newest-first — no server sort.
	const columns: ColumnDef[] = [
		{ key: 'status', label: 'Status', type: 'badge', sortable: false },
		{ key: 'kind', label: 'Kind', type: 'badge', sortable: false },
		{ key: 'reason', label: 'Reason', type: 'badge', sortable: false },
		{ key: 'reporter', label: 'Reporter', type: 'user', sortable: false },
		{ key: 'offenderId', label: 'Offender', type: 'user', sortable: false },
		{ key: 'messageText', label: 'Message', sortable: false },
		{ key: 'createdAt', label: 'Reported', type: 'datetime', sortable: false }
	];

	const load = (p: ListParams) =>
		adminApi.reports({
			status: activeStatus === 'all' ? undefined : activeStatus,
			page: p.page,
			pageSize: p.pageSize,
			q: p.q
		});

	// Action dialog
	let selected = $state<Row | null>(null);
	let open = $state(false);
	let busy = $state(false);
	let note = $state('');
	let doDelete = $state(false);
	let doBan = $state(false);

	function review(row: Row) {
		selected = row;
		note = '';
		doDelete = false;
		doBan = false;
		open = true;
	}

	async function resolve() {
		if (!selected) return;
		busy = true;
		try {
			await adminApi.resolveReport(String(selected._key), {
				note: note.trim() || undefined,
				deleteMessage: doDelete,
				banUser: doBan
			});
			toast.success('Report resolved');
			open = false;
			reloadNonce++;
		} catch (e) {
			toast.error((e as Error).message);
		} finally {
			busy = false;
		}
	}

	async function dismiss() {
		if (!selected) return;
		busy = true;
		try {
			await adminApi.dismissReport(String(selected._key), {
				note: note.trim() || undefined
			});
			toast.success('Report dismissed');
			open = false;
			reloadNonce++;
		} catch (e) {
			toast.error((e as Error).message);
		} finally {
			busy = false;
		}
	}
</script>

<div class="space-y-4">
	<div>
		<h1 class="text-xl font-semibold">Moderation</h1>
		<p class="text-sm text-muted-foreground">
			User &amp; content reports, plus live stories. Review a report to resolve (optionally deleting
			the message or suspending the offender) or dismiss it.
		</p>
	</div>

	<Tabs.Root value={urlTab} onValueChange={setTab}>
		<Tabs.List>
			<Tabs.Trigger value="reports">Reports</Tabs.Trigger>
			<Tabs.Trigger value="stories">Stories</Tabs.Trigger>
		</Tabs.List>

		<Tabs.Content value="reports" class="mt-4 space-y-4">
			<FilterChips
				chips={STATUSES.map((s) => ({ value: s, label: s }))}
				active={activeStatus}
				label="Filter reports by status"
				capitalize
				onSelect={(v) => (activeStatus = v as (typeof STATUSES)[number])}
			/>

			<DataTable
				{columns}
				{load}
				searchable
				searchPlaceholder="Search reason, notes, or target id…"
				onView={review}
				reloadKey={`${activeStatus}:${reloadNonce}:${live.moderation}`}
			/>
		</Tabs.Content>

		<Tabs.Content value="stories" class="mt-4 space-y-3">
			<p class="text-sm text-muted-foreground">
				Every story currently stored (24h-ephemeral). Delete removes the post; media files are
				reclaimed by the product API's sweeps.
			</p>
			{#if storyMeta}
				<ResourceExplorer
					table={storyMeta.table}
					columns={storyMeta.columns}
					caps={storyMeta.caps}
					searchable={storyMeta.searchable}
					searchPlaceholder="Search captions…"
					defaultSort={storyMeta.defaultSort}
				/>
			{:else}
				<p class="text-sm text-muted-foreground">Loading…</p>
			{/if}
		</Tabs.Content>
	</Tabs.Root>
</div>

<Dialog.Root bind:open>
	<Dialog.Content class="sm:max-w-lg">
		{#if selected}
			<Dialog.Header>
				<Dialog.Title>Review report</Dialog.Title>
				<Dialog.Description>
					{selected.kind} · {selected.reason} · reported {fmtDate(String(selected.createdAt ?? ''))}
				</Dialog.Description>
			</Dialog.Header>

			<div class="space-y-3 text-sm">
				{#if selected.messageText}
					<div class="rounded-lg bg-muted px-3 py-2">
						<p class="mb-0.5 text-xs text-muted-foreground">Reported message</p>
						<p class="break-words whitespace-pre-wrap">{selected.messageText}</p>
					</div>
				{/if}
				{#if selected.note}
					<div>
						<p class="text-xs text-muted-foreground">Reporter's note</p>
						<p class="break-words">{selected.note}</p>
					</div>
				{/if}
				{#if selected.offenderId}
					<p class="text-xs">
						<a
							href={`/users/${encodeURIComponent(String(selected.offenderId))}?tab=billing`}
							class="text-primary hover:underline"
						>
							Open offender's account &amp; billing
						</a>
					</p>
				{/if}

				{#if selected.status === 'open' || selected.status === 'reviewing'}
					<div class="space-y-2.5 border-t pt-3">
						{#if selected.kind === 'message'}
							<div class="flex items-center gap-2">
								<Checkbox id="mod-delete" bind:checked={doDelete} />
								<Label for="mod-delete" class="font-normal">Delete the reported message</Label>
							</div>
						{/if}
						{#if selected.offenderId}
							<div class="flex items-center gap-2">
								<Checkbox id="mod-ban" bind:checked={doBan} />
								<Label for="mod-ban" class="font-normal">Suspend the offender's account</Label>
							</div>
						{/if}
						<Textarea bind:value={note} placeholder="Resolution note (optional)" rows={2} />
					</div>
				{:else}
					<p class="text-xs text-muted-foreground">
						This report is already {selected.status}.
					</p>
				{/if}
			</div>

			<Dialog.Footer>
				<Button variant="ghost" disabled={busy} onclick={() => (open = false)}>Close</Button>
				{#if selected.status === 'open' || selected.status === 'reviewing'}
					<Button variant="outline" disabled={busy} onclick={dismiss}>Dismiss</Button>
					<Button disabled={busy} onclick={resolve}>
						{busy ? 'Working…' : 'Resolve'}
					</Button>
				{/if}
			</Dialog.Footer>
		{/if}
	</Dialog.Content>
</Dialog.Root>
