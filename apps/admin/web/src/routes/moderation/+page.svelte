<script lang="ts">
	import { toast } from 'svelte-sonner';
	import * as Dialog from '@pendi/ui/dialog';
	import { Button } from '@pendi/ui/button';
	import { Textarea } from '@pendi/ui/textarea';
	import { adminApi } from '$lib/admin-client';
	import { fmtDate } from '$lib/format';
	import type { ColumnDef, ListParams, Row } from '$lib/types';
	import DataTable from '$lib/components/data-table.svelte';

	const STATUSES = ['open', 'reviewing', 'resolved', 'dismissed', 'all'] as const;
	let activeStatus = $state<(typeof STATUSES)[number]>('open');
	let reloadNonce = $state(0);

	const columns: ColumnDef[] = [
		{ key: 'status', label: 'Status', type: 'badge' },
		{ key: 'kind', label: 'Kind', type: 'badge' },
		{ key: 'reason', label: 'Reason', type: 'badge' },
		{ key: 'reporter', label: 'Reporter', type: 'user' },
		{ key: 'offenderId', label: 'Offender', type: 'user' },
		{ key: 'messageText', label: 'Message' },
		{ key: 'createdAt', label: 'Reported', type: 'datetime' }
	];

	const load = (p: ListParams) =>
		adminApi.reports({
			status: activeStatus === 'all' ? undefined : activeStatus,
			page: p.page,
			pageSize: p.pageSize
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
			User &amp; content reports. Review one to resolve (optionally deleting the message or
			suspending the offender) or dismiss it.
		</p>
	</div>

	<div class="flex flex-wrap gap-1.5">
		{#each STATUSES as s (s)}
			<button
				type="button"
				onclick={() => (activeStatus = s)}
				class="rounded-lg px-2.5 py-1.5 text-xs capitalize ring-1 transition-colors {activeStatus ===
				s
					? 'bg-primary/10 text-primary ring-primary/30'
					: 'ring-border hover:bg-muted'}"
			>
				{s}
			</button>
		{/each}
	</div>

	<DataTable {columns} {load} onView={review} reloadKey={`${activeStatus}:${reloadNonce}`} />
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

				{#if selected.status === 'open' || selected.status === 'reviewing'}
					<div class="space-y-2 border-t pt-3">
						{#if selected.kind === 'message'}
							<label class="flex items-center gap-2">
								<input type="checkbox" bind:checked={doDelete} />
								Delete the reported message
							</label>
						{/if}
						{#if selected.offenderId}
							<label class="flex items-center gap-2">
								<input type="checkbox" bind:checked={doBan} />
								Suspend the offender's account
							</label>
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
