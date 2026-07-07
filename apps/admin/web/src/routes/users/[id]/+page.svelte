<script lang="ts">
	import { toast } from 'svelte-sonner';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { Badge } from '@pendi/ui/badge';
	import { Button } from '@pendi/ui/button';
	import { Textarea } from '@pendi/ui/textarea';
	import * as Dialog from '@pendi/ui/dialog';
	import * as Tabs from '@pendi/ui/tabs';
	import { ArrowLeft, MailCheck, LogOut, Trash2, Ban, ShieldCheck } from '@lucide/svelte';
	import { adminApi, type UserBillingView } from '$lib/admin-client';
	import { fmtDate, relTime } from '$lib/format';
	import type { ResourceMeta, UserDetail } from '$lib/types';
	import ResourceExplorer from '$lib/components/resource-explorer.svelte';
	import UserBillingPanel from '$lib/components/user-billing-panel.svelte';
	import JsonView from '$lib/components/json-view.svelte';
	import ConfirmDialog from '$lib/components/confirm-dialog.svelte';

	const id = $derived(page.params.id ?? '');
	const TAB_VALUES = ['overview', 'billing', 'data'] as const;
	type Tab = (typeof TAB_VALUES)[number];

	// ?tab= / ?table= deep links (e.g. ?tab=data&table=device_token for push debugging).
	const urlTab = $derived.by((): Tab => {
		const t = page.url.searchParams.get('tab');
		return (TAB_VALUES as readonly string[]).includes(t ?? '') ? (t as Tab) : 'overview';
	});

	let detail = $state<UserDetail | null>(null);
	let billing = $state<UserBillingView | null>(null);
	let billingLoading = $state(false);
	let billingError = $state(false);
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
	// The data tab's chips, grouped the same way /data groups tables.
	const scopedGroups = $derived.by(() => {
		const order: string[] = [];
		const byGroup: Record<string, ResourceMeta[]> = {};
		for (const m of scoped) {
			if (!byGroup[m.group]) {
				byGroup[m.group] = [];
				order.push(m.group);
			}
			byGroup[m.group].push(m);
		}
		return order.map((g) => [g, byGroup[g]] as const);
	});

	function setTab(value: string) {
		const u = new URL(page.url);
		if (value === 'overview') u.searchParams.delete('tab');
		else u.searchParams.set('tab', value);
		if (value !== 'data') u.searchParams.delete('table');
		void goto(`${u.pathname}${u.search}`, { replaceState: true, keepFocus: true, noScroll: true });
	}

	function setTable(table: string) {
		activeTable = table;
		const u = new URL(page.url);
		u.searchParams.set('tab', 'data');
		u.searchParams.set('table', table);
		void goto(`${u.pathname}${u.search}`, { replaceState: true, keepFocus: true, noScroll: true });
	}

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
			const urlTable = page.url.searchParams.get('table');
			if (urlTable && scoped.some((r) => r.table === urlTable)) {
				activeTable = urlTable;
			} else if (!activeTable) {
				const firstWithRows = scoped.find((r) => (d.counts[r.table] ?? 0) > 0);
				activeTable = firstWithRows?.table ?? scoped[0]?.table ?? '';
			}
		} catch (e) {
			error = (e as Error).message;
		} finally {
			loading = false;
		}
	}

	// A non-invasive billing/AI snapshot for the overview tab. Failures here
	// never block the rest of the 360 view.
	async function loadBilling() {
		billing = null;
		billingError = false;
		billingLoading = true;
		try {
			billing = await adminApi.userBilling(id);
		} catch {
			// Best-effort, but surface the failure instead of asserting "on Free".
			billingError = true;
		} finally {
			billingLoading = false;
		}
	}

	// Refetch when the route id changes.
	$effect(() => {
		void id;
		void reload();
		void loadBilling();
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
					{#if u.providers?.length}
						<div class="mt-2 flex flex-wrap gap-1.5">
							{#each u.providers as pr (pr.providerId + pr.accountId)}
								<Badge
									variant="outline"
									class="gap-1 font-normal"
									title={pr.accountId ? `Provider account id: ${pr.accountId}` : undefined}
								>
									<span class="capitalize">{pr.providerId}</span>
									{#if pr.providerId !== 'credential' && pr.accountId}
										<span class="font-mono text-[0.65rem] text-muted-foreground"
											>{pr.accountId}</span
										>
									{/if}
								</Badge>
							{/each}
						</div>
					{/if}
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

		<Tabs.Root value={urlTab} onValueChange={setTab}>
			<Tabs.List>
				<Tabs.Trigger value="overview">Overview</Tabs.Trigger>
				<Tabs.Trigger value="billing">Billing &amp; AI</Tabs.Trigger>
				<Tabs.Trigger value="data">Data</Tabs.Trigger>
			</Tabs.List>

			<Tabs.Content value="overview" class="mt-4 space-y-5">
				<!-- Billing snapshot -->
				<section class="space-y-2">
					<div class="flex items-center justify-between">
						<h2 class="text-sm font-semibold">Billing &amp; AI</h2>
						<button
							type="button"
							class="text-xs text-muted-foreground hover:text-foreground"
							onclick={() => setTab('billing')}
						>
							Open billing tab
						</button>
					</div>
					{#if billing}
						{@const b = billing}
						<div class="rounded-xl bg-card p-4 ring-1 ring-border">
							<div class="flex flex-wrap items-center gap-1.5">
								<Badge variant="secondary" class="capitalize">{b.usage.tier}</Badge>
								{#if b.usage.status}<Badge variant="outline">{b.usage.status}</Badge>{/if}
								<Badge
									variant="secondary"
									class={b.usage.aiEntitled ? '' : 'text-muted-foreground'}
								>
									{b.usage.aiEntitled ? 'AI entitled' : 'AI off'}
								</Badge>
								{#if b.flags.trialConsumed}<Badge variant="secondary">trial consumed</Badge>{/if}
								{#if b.flags.abuse}
									<Badge variant="secondary" class="text-destructive">abuse flagged</Badge>
								{/if}
								{#if b.flags.tombstoned}
									<Badge variant="secondary" class="text-destructive">tombstoned</Badge>
								{/if}
							</div>
							<div class="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted-foreground">
								<span>
									Tokens this period
									<span class="font-semibold text-foreground tabular-nums">
										{b.usage.tokensThisPeriod.toLocaleString()}</span
									>{b.usage.tokenBudget != null
										? ` / ${b.usage.tokenBudget.toLocaleString()}`
										: ' / ∞'}
								</span>
								<span>
									Today
									<span class="font-semibold text-foreground tabular-nums"
										>{b.usage.tokensToday.toLocaleString()}</span
									>
								</span>
								<span>Window {b.usage.periodDays}d</span>
							</div>
						</div>
					{:else if billingLoading}
						<p class="text-sm text-muted-foreground">Loading billing…</p>
					{:else if billingError}
						<p class="text-sm text-destructive">Couldn't load billing.</p>
					{:else}
						<p class="text-sm text-muted-foreground">
							No billing record yet; this account is on Free.
						</p>
					{/if}
				</section>

				<!-- Profile -->
				<section class="space-y-2">
					<h2 class="text-sm font-semibold">Onboarding profile</h2>
					{#if detail.profile}
						<JsonView value={detail.profile} max={320} />
					{:else}
						<p class="text-sm text-muted-foreground">
							No profile yet; onboarding is not completed.
						</p>
					{/if}
				</section>
			</Tabs.Content>

			<Tabs.Content value="billing" class="mt-4">
				<!-- The full support panel — same actions as Billing, no tab hopping. -->
				<UserBillingPanel userId={id} showIdentity={false} />
			</Tabs.Content>

			<Tabs.Content value="data" class="mt-4">
				{@const counts = detail.counts}
				<div class="grid gap-5 lg:grid-cols-[15rem_minmax(0,1fr)] lg:items-start">
					<!-- Table picker: wrapping chips on mobile, a sticky vertical rail on
					     desktop, so switching tables never scrolls the data out of view.
					     lg:px-1 gives the button focus/selection rings room inside the
					     scroll container (overflow-y-auto also clips overflow-x). -->
					<nav
						class="space-y-3 lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto lg:px-1"
						aria-label="User data tables"
					>
						{#each scopedGroups as [group, items] (group)}
							<div class="space-y-1">
								<p
									class="px-1 text-[0.7rem] font-semibold tracking-wider text-muted-foreground uppercase"
								>
									{group}
								</p>
								<div class="flex flex-wrap gap-1.5 lg:flex-col">
									{#each items as m (m.table)}
										{@const count = counts[m.table] ?? 0}
										<button
											type="button"
											aria-pressed={activeTable === m.table}
											onclick={() => setTable(m.table)}
											class="inline-flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs ring-1 transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none lg:w-full {activeTable ===
											m.table
												? 'bg-primary/10 text-primary ring-primary/30'
												: count === 0
													? 'text-muted-foreground ring-border hover:bg-muted hover:text-foreground'
													: 'ring-border hover:bg-muted'}"
										>
											<span>{m.label}</span>
											<span
												class="tabular-nums {activeTable === m.table
													? ''
													: 'text-muted-foreground'} {count === 0 ? 'opacity-70' : 'font-semibold'}"
											>
												{count}
											</span>
										</button>
									{/each}
								</div>
							</div>
						{/each}
					</nav>

					<div class="min-w-0 space-y-2">
						{#if activeMeta}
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
						{:else}
							<p class="py-10 text-center text-sm text-muted-foreground">
								Select a table to view its records.
							</p>
						{/if}
					</div>
				</div>
			</Tabs.Content>
		</Tabs.Root>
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
	description="Permanently erases the account and ALL of their data across every table, cancels any active subscription, and writes the deletion-surviving billing safeguards. This cannot be undone."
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
