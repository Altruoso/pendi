<script lang="ts">
	import { toast } from 'svelte-sonner';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { Badge } from '@pendi/ui/badge';
	import { Button } from '@pendi/ui/button';
	import { Textarea } from '@pendi/ui/textarea';
	import * as Dialog from '@pendi/ui/dialog';
	import { ArrowLeft, MailCheck, LogOut, Trash2, Ban, ShieldCheck } from '@lucide/svelte';
	import { adminApi } from '$lib/admin-client';
	import { fmtDate, relTime } from '$lib/format';
	import type { ResourceMeta, UserDetail } from '$lib/types';
	import ResourceExplorer from '$lib/components/resource-explorer.svelte';
	import JsonView from '$lib/components/json-view.svelte';
	import ConfirmDialog from '$lib/components/confirm-dialog.svelte';

	const id = $derived(page.params.id ?? '');

	let detail = $state<UserDetail | null>(null);
	let meta = $state<ResourceMeta[]>([]);
	let error = $state<string | null>(null);
	let loading = $state(true);
	let activeTable = $state<string>('');
	let busy = $state(false);

	let revokeOpen = $state(false);
	let purgeOpen = $state(false);
	let suspendOpen = $state(false);
	let reinstateOpen = $state(false);
	let suspendReason = $state('');

	const scoped = $derived(meta.filter((m) => m.userScoped && m.table !== 'user'));
	const activeMeta = $derived(scoped.find((m) => m.table === activeTable));

	async function reload() {
		loading = true;
		error = null;
		try {
			const [d, m] = await Promise.all([
				adminApi.user(id),
				meta.length ? Promise.resolve(meta) : adminApi.meta()
			]);
			detail = d;
			meta = m;
			if (!activeTable) {
				const firstWithRows = scoped.find((r) => (d.counts[r.table] ?? 0) > 0);
				activeTable = firstWithRows?.table ?? scoped[0]?.table ?? '';
			}
		} catch (e) {
			error = (e as Error).message;
		} finally {
			loading = false;
		}
	}

	// Refetch when the route id changes.
	$effect(() => {
		void id;
		void reload();
	});

	async function verifyEmail() {
		busy = true;
		try {
			await adminApi.verifyEmail(id);
			toast.success('Email marked verified');
			await reload();
		} catch (e) {
			toast.error((e as Error).message);
		} finally {
			busy = false;
		}
	}

	async function revokeSessions() {
		busy = true;
		try {
			const r = await adminApi.revokeSessions(id);
			revokeOpen = false;
			toast.success(`Revoked ${r.revoked} session(s)`);
			await reload();
		} catch (e) {
			toast.error((e as Error).message);
		} finally {
			busy = false;
		}
	}

	async function purgeUser() {
		busy = true;
		try {
			await adminApi.purgeUser(id);
			toast.success('User and all data erased');
			await goto('/users');
		} catch (e) {
			toast.error((e as Error).message);
			busy = false;
		}
	}

	function openSuspend() {
		suspendReason = '';
		suspendOpen = true;
	}

	async function suspendUser() {
		busy = true;
		try {
			await adminApi.banUser(id, suspendReason.trim() || undefined);
			suspendOpen = false;
			toast.success('Account suspended');
			await reload();
		} catch (e) {
			toast.error((e as Error).message);
		} finally {
			busy = false;
		}
	}

	async function reinstateUser() {
		busy = true;
		try {
			await adminApi.unbanUser(id);
			reinstateOpen = false;
			toast.success('Account reinstated');
			await reload();
		} catch (e) {
			toast.error((e as Error).message);
		} finally {
			busy = false;
		}
	}
</script>

<div class="space-y-5">
	<a
		href="/users"
		class="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
	>
		<ArrowLeft class="size-4" /> Users
	</a>

	{#if loading && !detail}
		<p class="text-sm text-muted-foreground">Loading…</p>
	{:else if error}
		<p class="text-sm text-destructive">{error}</p>
	{:else if detail}
		{@const u = detail.user}
		<!-- Header -->
		<div class="rounded-xl bg-card p-5 ring-1 ring-border">
			<div class="flex flex-wrap items-start justify-between gap-4">
				<div class="min-w-0">
					<div class="flex items-center gap-2">
						<h1 class="truncate text-xl font-semibold">{u.name || u.email || id}</h1>
						{#if u.emailVerified}
							<Badge variant="secondary">verified</Badge>
						{:else}
							<Badge variant="secondary" class="text-destructive">unverified</Badge>
						{/if}
						{#if u.banned}
							<Badge variant="secondary" class="text-destructive">suspended</Badge>
						{/if}
					</div>
					<p class="text-sm text-muted-foreground">{u.email}</p>
					<p class="mt-1 font-mono text-xs text-muted-foreground">{id}</p>
					<div class="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
						<span>Joined {fmtDate(u.createdAt)}</span>
						<span>Last seen {relTime(u.lastSeenAt)}</span>
						<span>{u.sessions ?? 0} session(s)</span>
						<span>Avatar: {u.hasAvatar ? 'yes' : 'no'}</span>
					</div>
				</div>
				<div class="flex flex-wrap gap-2">
					{#if !u.emailVerified}
						<Button variant="outline" size="sm" disabled={busy} onclick={verifyEmail}>
							<MailCheck /> Verify email
						</Button>
					{/if}
					<Button variant="outline" size="sm" disabled={busy} onclick={() => (revokeOpen = true)}>
						<LogOut /> Revoke sessions
					</Button>
					{#if u.banned}
						<Button
							variant="outline"
							size="sm"
							disabled={busy}
							onclick={() => (reinstateOpen = true)}
						>
							<ShieldCheck /> Reinstate
						</Button>
					{:else}
						<Button variant="outline" size="sm" disabled={busy} onclick={openSuspend}>
							<Ban /> Suspend
						</Button>
					{/if}
					<Button
						variant="destructive"
						size="sm"
						disabled={busy}
						onclick={() => (purgeOpen = true)}
					>
						<Trash2 /> Delete user
					</Button>
				</div>
			</div>

			{#if detail.signals.length}
				<div class="mt-4 flex flex-wrap gap-1.5">
					{#each detail.signals as s (s.key)}
						<Badge variant="secondary" class={s.severity === 'warning' ? 'text-destructive' : ''}>
							{s.label}
						</Badge>
					{/each}
				</div>
			{/if}
		</div>

		<!-- Counts / data tabs -->
		<div class="flex flex-wrap gap-1.5">
			{#each scoped as m (m.table)}
				{@const c = detail.counts[m.table] ?? 0}
				<button
					type="button"
					onclick={() => (activeTable = m.table)}
					class="rounded-lg px-2.5 py-1.5 text-xs ring-1 transition-colors {activeTable === m.table
						? 'bg-primary/10 text-primary ring-primary/30'
						: c > 0
							? 'ring-border hover:bg-muted'
							: 'text-muted-foreground ring-border'}"
				>
					{m.label} <span class="font-semibold tabular-nums">{c}</span>
				</button>
			{/each}
		</div>

		{#if activeMeta}
			<div class="space-y-2">
				<h2 class="text-sm font-semibold">{activeMeta.label}</h2>
				{#key activeMeta.table}
					<ResourceExplorer
						table={activeMeta.table}
						columns={activeMeta.columns}
						caps={activeMeta.caps}
						searchable={activeMeta.searchable}
						defaultSort={activeMeta.defaultSort}
						userId={id}
					/>
				{/key}
			</div>
		{/if}

		<!-- Profile -->
		<section class="space-y-2">
			<h2 class="text-sm font-semibold">Onboarding profile</h2>
			{#if detail.profile}
				<JsonView value={detail.profile} max={320} />
			{:else}
				<p class="text-sm text-muted-foreground">No profile — onboarding not completed.</p>
			{/if}
		</section>
	{/if}
</div>

<ConfirmDialog
	bind:open={revokeOpen}
	title="Revoke all sessions?"
	description="Signs this user out of every device. They can sign back in."
	confirmLabel="Revoke sessions"
	loading={busy}
	onConfirm={revokeSessions}
/>

<ConfirmDialog
	bind:open={purgeOpen}
	title="Delete this user?"
	description="Permanently erases the account and ALL of their data across every table. This cannot be undone."
	confirmLabel="Delete everything"
	destructive
	loading={busy}
	onConfirm={purgeUser}
/>

<Dialog.Root bind:open={suspendOpen}>
	<Dialog.Content class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>Suspend this account?</Dialog.Title>
			<Dialog.Description>
				Signs them out everywhere and blocks sign-in until reinstated. Their data is kept.
			</Dialog.Description>
		</Dialog.Header>
		<Textarea
			bind:value={suspendReason}
			placeholder="Reason (optional, for the audit log)"
			rows={2}
		/>
		<Dialog.Footer>
			<Button variant="ghost" disabled={busy} onclick={() => (suspendOpen = false)}>Cancel</Button>
			<Button variant="destructive" disabled={busy} onclick={suspendUser}>
				{busy ? 'Working…' : 'Suspend'}
			</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>

<ConfirmDialog
	bind:open={reinstateOpen}
	title="Reinstate this account?"
	description="Restores access. They can sign in again."
	confirmLabel="Reinstate"
	loading={busy}
	onConfirm={reinstateUser}
/>
