<script lang="ts">
	import { toast } from 'svelte-sonner';
	import { live } from '$lib/live.svelte';
	import { Button } from '@pendi/ui/button';
	import { Input } from '@pendi/ui/input';
	import { Label } from '@pendi/ui/label';
	import { Badge } from '@pendi/ui/badge';
	import * as Table from '@pendi/ui/table';
	import * as Select from '@pendi/ui/select';
	import { Plus, Trash2 } from '@lucide/svelte';
	import {
		adminApi,
		AdminApiError,
		type AccessCode,
		type CreateCodeInput
	} from '$lib/admin-client';
	import { fmtDate } from '$lib/format';

	const errMsg = (e: unknown) =>
		e instanceof AdminApiError || e instanceof Error ? e.message : 'Something went wrong';

	const KIND_LABELS: Record<string, string> = {
		free_forever: 'Free forever',
		free_days: 'Free days',
		percent_off: 'Percent off'
	};

	let loading = $state(true);
	let codes = $state<AccessCode[]>([]);
	let issuing = $state(false);
	let form = $state({
		kind: 'free_forever',
		value: '',
		maxRedemptions: '',
		expiresAt: '',
		note: '',
		custom: ''
	});

	async function load() {
		loading = true;
		try {
			codes = await adminApi.listCodes();
		} catch (e) {
			toast.error(errMsg(e));
		} finally {
			loading = false;
		}
	}

	async function issueCode() {
		const kind = form.kind as AccessCode['kind'];
		const body: CreateCodeInput = { kind };
		if (form.custom.trim()) body.code = form.custom.trim();
		if (kind === 'free_days' || kind === 'percent_off') {
			const v = Number(form.value);
			if (!Number.isFinite(v) || v <= 0) {
				toast.error(kind === 'free_days' ? 'Enter a number of days.' : 'Enter a percent (1-100).');
				return;
			}
			body.value = Math.trunc(v);
		}
		// A `type="number"` input binds as a number (or null when empty), so never
		// assume a string here — coerce before testing for a value.
		const maxRedemptions = String(form.maxRedemptions ?? '').trim();
		if (maxRedemptions) {
			const m = Number(maxRedemptions);
			if (!Number.isFinite(m) || m < 1) {
				toast.error('Max redemptions must be at least 1.');
				return;
			}
			body.maxRedemptions = Math.trunc(m);
		}
		if (form.expiresAt) body.expiresAt = new Date(form.expiresAt).toISOString();
		if (form.note.trim()) body.note = form.note.trim();

		issuing = true;
		try {
			const created = await adminApi.createCode(body);
			codes = [created, ...codes];
			form = {
				kind: 'free_forever',
				value: '',
				maxRedemptions: '',
				expiresAt: '',
				note: '',
				custom: ''
			};
			toast.success(`Issued ${created.code}`);
		} catch (e) {
			toast.error(errMsg(e));
		} finally {
			issuing = false;
		}
	}

	async function revokeCode(c: AccessCode) {
		if (!c.id) return;
		try {
			await adminApi.revokeCode(c.id);
			codes = codes.map((x) => (x.id === c.id ? { ...x, revoked: true } : x));
			toast.success(`Revoked ${c.code}`);
		} catch (e) {
			toast.error(errMsg(e));
		}
	}

	function codeStatus(c: AccessCode): string {
		if (c.revoked) return 'revoked';
		if (c.expiresAt && Date.parse(c.expiresAt) < Date.now()) return 'expired';
		if (c.maxRedemptions != null && c.redemptions >= c.maxRedemptions) return 'used up';
		return 'active';
	}

	function describeCode(c: AccessCode): string {
		if (c.kind === 'free_forever') return 'Free forever';
		if (c.kind === 'free_days') return `Free ${c.value ?? 0} days`;
		return `${c.value ?? 0}% off`;
	}

	// Initial load, and reload whenever a code is redeemed live (the bus bumps
	// live.codes → this effect re-runs). Reading live.codes registers the dep.
	$effect(() => {
		void live.codes;
		void load();
	});
</script>

<div class="space-y-4">
	<p class="text-sm text-muted-foreground">
		Reviewer and tester bypass. A code redeems into a comp entitlement: no card, no provider. Leave
		the code field blank to auto-generate one.
	</p>

	<div class="flex flex-wrap items-end gap-2">
		<div class="space-y-1">
			<Label class="text-xs">Kind</Label>
			<Select.Root type="single" bind:value={form.kind} disabled={issuing}>
				<Select.Trigger class="h-9 w-40">{KIND_LABELS[form.kind]}</Select.Trigger>
				<Select.Content>
					<Select.Item value="free_forever" label="Free forever" />
					<Select.Item value="free_days" label="Free days" />
					<Select.Item value="percent_off" label="Percent off" />
				</Select.Content>
			</Select.Root>
		</div>
		{#if form.kind === 'free_days' || form.kind === 'percent_off'}
			<div class="space-y-1">
				<Label class="text-xs">{form.kind === 'free_days' ? 'Days' : 'Percent'}</Label>
				<Input class="h-9 w-24" type="number" bind:value={form.value} disabled={issuing} />
			</div>
		{/if}
		<div class="space-y-1">
			<Label class="text-xs">Max redemptions</Label>
			<Input
				class="h-9 w-32"
				type="number"
				placeholder="unlimited"
				bind:value={form.maxRedemptions}
				disabled={issuing}
			/>
		</div>
		<div class="space-y-1">
			<Label class="text-xs">Expires</Label>
			<Input class="h-9 w-40" type="date" bind:value={form.expiresAt} disabled={issuing} />
		</div>
		<div class="flex-1 space-y-1">
			<Label class="text-xs">Note</Label>
			<Input
				class="h-9"
				placeholder="e.g. App Store reviewer"
				bind:value={form.note}
				disabled={issuing}
			/>
		</div>
		<div class="space-y-1">
			<Label class="text-xs">Custom code (optional)</Label>
			<Input class="h-9 w-40" placeholder="auto" bind:value={form.custom} disabled={issuing} />
		</div>
		<Button onclick={issueCode} disabled={issuing}>
			<Plus />
			{issuing ? 'Issuing…' : 'Issue code'}
		</Button>
	</div>

	{#if loading}
		<p class="text-sm text-muted-foreground">Loading…</p>
	{:else}
		<div class="overflow-x-auto rounded-lg ring-1 ring-border">
			<Table.Root>
				<Table.Header>
					<Table.Row class="bg-muted/40">
						<Table.Head>Code</Table.Head>
						<Table.Head>Kind</Table.Head>
						<Table.Head class="text-right">Redemptions</Table.Head>
						<Table.Head>Expires</Table.Head>
						<Table.Head>Status</Table.Head>
						<Table.Head>Note</Table.Head>
						<Table.Head></Table.Head>
					</Table.Row>
				</Table.Header>
				<Table.Body>
					{#each codes as c (c.id ?? c.code)}
						{@const status = codeStatus(c)}
						<Table.Row>
							<Table.Cell class="font-mono text-sm">{c.code}</Table.Cell>
							<Table.Cell>{describeCode(c)}</Table.Cell>
							<Table.Cell class="text-right tabular-nums">
								{c.redemptions}{c.maxRedemptions != null ? ` / ${c.maxRedemptions}` : ''}
							</Table.Cell>
							<Table.Cell class="text-xs text-muted-foreground">
								{c.expiresAt ? fmtDate(c.expiresAt) : 'never'}
							</Table.Cell>
							<Table.Cell>
								<Badge
									variant="secondary"
									class={status === 'active' ? '' : 'text-muted-foreground'}
								>
									{status}
								</Badge>
							</Table.Cell>
							<Table.Cell class="max-w-40 truncate text-xs text-muted-foreground">
								{c.note ?? ''}
							</Table.Cell>
							<Table.Cell class="text-right">
								{#if !c.revoked}
									<Button
										variant="ghost"
										size="icon-sm"
										aria-label="Revoke code"
										onclick={() => revokeCode(c)}
									>
										<Trash2 />
									</Button>
								{/if}
							</Table.Cell>
						</Table.Row>
					{/each}
					{#if codes.length === 0}
						<Table.Row>
							<Table.Cell colspan={7} class="py-6 text-center text-sm text-muted-foreground">
								No access codes issued yet.
							</Table.Cell>
						</Table.Row>
					{/if}
				</Table.Body>
			</Table.Root>
		</div>
	{/if}
</div>
