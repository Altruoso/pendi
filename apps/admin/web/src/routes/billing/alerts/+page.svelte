<script lang="ts">
	import { toast } from 'svelte-sonner';
	import { Button } from '@pendi/ui/button';
	import { Badge } from '@pendi/ui/badge';
	import * as Table from '@pendi/ui/table';
	import { CircleAlert, CircleCheck, CircleSlash, Copy, ShieldAlert, Wrench } from '@lucide/svelte';
	import { adminApi, AdminApiError, type BillingAlertsView } from '$lib/admin-client';
	import { live } from '$lib/live.svelte';
	import { fmtDate, relTime } from '$lib/format';
	import ConfirmDialog from '$lib/components/confirm-dialog.svelte';

	const errMsg = (e: unknown) =>
		e instanceof AdminApiError || e instanceof Error ? e.message : 'Something went wrong';

	let view = $state<BillingAlertsView | null>(null);
	let loadError = $state<string | null>(null);
	let acting = $state(false);

	async function load() {
		try {
			view = await adminApi.billingAlerts();
			loadError = null;
		} catch (e) {
			loadError = errMsg(e);
		}
	}

	$effect(() => {
		void live.alerts; // billing.alert cues re-derive the whole view
		void load();
	});

	// One-click duplicate resolution: cancel the WEB sub at period end, gated by
	// the shared ConfirmDialog (never a browser confirm).
	let confirmOpen = $state(false);
	let pending = $state<{ userId: string; email: string } | null>(null);
	function askCancelWeb(row: { userId: string; email: string }) {
		pending = row;
		confirmOpen = true;
	}
	async function confirmCancelWeb() {
		const target = pending;
		pending = null;
		confirmOpen = false;
		if (!target) return;
		acting = true;
		try {
			await adminApi.cancelSub(target.userId, 'period_end');
			// On a true duplicate the server returns success (and audits the
			// mutation) — the store sub remains, so say the WHOLE truth, not just
			// the web half.
			toast.success(
				'Web subscription set to cancel at period end. The store subscription remains – only the user can cancel it there.'
			);
		} catch (e) {
			if (e instanceof AdminApiError && e.code === 'STORE_CANCEL_UNAVAILABLE') {
				// Store-only sub: nothing was web-cancelable — the server's honest
				// explanation is guidance, not a failure. Matched on the machine-
				// readable code, never a blanket 400 (a real 400 must read as an
				// error).
				toast.message(e.message);
			} else {
				toast.error(errMsg(e));
			}
		} finally {
			acting = false;
		}
		await load();
	}

	async function ack(id: string) {
		acting = true;
		try {
			await adminApi.ackBillingAlert(id);
			toast.success('Alert acknowledged');
			await load();
		} catch (e) {
			toast.error(errMsg(e));
		} finally {
			acting = false;
		}
	}

	const userHref = (id: string) => `/users/${encodeURIComponent(id)}?tab=billing`;

	// Presentation-only: map the provider id from the agnostic webhook-health
	// data to a human label + a fix-it hint. The domain data stays keyed by
	// provider id; only this UI layer knows the display strings.
	const WEBHOOK_LABELS: Record<string, { label: string; hint: string }> = {
		rc: {
			label: 'RevenueCat (App Store / Play)',
			hint: 'No RevenueCat webhook received while store subscriptions are live — check the RC dashboard webhook URL, its Authorization header, and that Sandbox events are enabled.'
		},
		dodo: {
			label: 'Dodo (web)',
			hint: 'No Dodo webhook received while web subscriptions are live — check the Dodo dashboard webhook and its signing secret.'
		}
	};
	const webhookLabel = (p: string) => WEBHOOK_LABELS[p]?.label ?? p;
	const webhookHint = (p: string) =>
		WEBHOOK_LABELS[p]?.hint ??
		'This provider webhook has gone silent while subscriptions are live.';
</script>

<div class="space-y-5">
	<p class="text-sm text-muted-foreground">
		Everything that needs a human: two billing methods at once, store subscriptions outliving a
		block, deletion cancels that stalled, and revocations we couldn't attribute. Updates live.
	</p>

	{#if loadError}
		<p class="text-sm text-destructive">{loadError}</p>
	{:else if !view}
		<p class="text-sm text-muted-foreground">Loading alerts…</p>
	{:else}
		{@const v = view}
		<p class="text-xs text-muted-foreground">Checked {fmtDate(v.generatedAt)}</p>

		<!-- Duplicate billing -->
		<section class="rounded-xl bg-card ring-1 ring-border">
			<div class="flex items-center gap-2 border-b px-4 py-3">
				<Copy class="size-4 text-muted-foreground" />
				<h2 class="text-sm font-semibold">Duplicate billing</h2>
				<Badge variant={v.duplicates.length ? 'destructive' : 'secondary'}>
					{v.duplicates.length}
				</Badge>
			</div>
			<div class="space-y-3 p-4">
				<p class="text-xs text-muted-foreground">
					Two live billing methods on one account (web + store, or more than one store sub). Resolve
					by cancelling the web subscription at period end – the user keeps everything they paid for
					and the store becomes the single biller. Store-only duplicates must be resolved in the
					store; Pendi cannot cancel store billing.
				</p>
				{#if v.truncated.duplicates}
					<p class="text-xs font-medium text-amber-600 dark:text-amber-400">
						Showing the first 500 candidates by most recent update – the list may be incomplete. The
						Overview's duplicate count covers everything.
					</p>
				{/if}
				{#if v.duplicates.length === 0}
					<p class="text-sm text-muted-foreground">No duplicate billing right now.</p>
				{:else}
					<div class="overflow-x-auto rounded-lg ring-1 ring-border">
						<Table.Root>
							<Table.Header>
								<Table.Row class="bg-muted/40">
									<Table.Head>User</Table.Head>
									<Table.Head>Web (Dodo)</Table.Head>
									<Table.Head>Store (RC)</Table.Head>
									<Table.Head class="text-right">Resolution</Table.Head>
								</Table.Row>
							</Table.Header>
							<Table.Body>
								{#each v.duplicates as d (d.userId)}
									<Table.Row>
										<Table.Cell>
											<a class="text-primary hover:underline" href={userHref(d.userId)}>
												{d.email || d.name || d.userId}
											</a>
										</Table.Cell>
										<Table.Cell>
											{#if d.sources.dodo?.status}
												<Badge variant="outline" class="capitalize">{d.sources.dodo?.status}</Badge>
											{:else}
												<span class="text-xs text-muted-foreground">—</span>
											{/if}
										</Table.Cell>
										<Table.Cell>
											<span class="flex items-center gap-1.5">
												{#if d.sources.rc?.status}
													<Badge variant="outline" class="capitalize">{d.sources.rc?.status}</Badge>
												{/if}
												{#if d.sources.rc?.store}
													<span class="text-xs text-muted-foreground">{d.sources.rc?.store}</span>
												{/if}
												{#if d.sources.rc?.multiStore}
													<Badge variant="destructive">multi-store</Badge>
												{/if}
											</span>
										</Table.Cell>
										<Table.Cell class="text-right">
											{#if d.webCancelable}
												<Button
													variant="outline"
													size="sm"
													disabled={acting}
													onclick={() => askCancelWeb(d)}
												>
													Cancel web sub at period end
												</Button>
											{:else}
												<span class="text-xs text-muted-foreground">Resolve in the store</span>
											{/if}
										</Table.Cell>
									</Table.Row>
								{/each}
							</Table.Body>
						</Table.Root>
					</div>
				{/if}
			</div>
		</section>

		<!-- Store sub still billing a blocked account -->
		<section class="rounded-xl bg-card ring-1 ring-border">
			<div class="flex items-center gap-2 border-b px-4 py-3">
				<ShieldAlert class="size-4 text-muted-foreground" />
				<h2 class="text-sm font-semibold">Store sub still billing a blocked account</h2>
				<Badge variant={v.storeSubOnBlock.length ? 'destructive' : 'secondary'}>
					{v.storeSubOnBlock.length}
				</Badge>
			</div>
			<div class="space-y-3 p-4">
				<p class="text-xs text-muted-foreground">
					These accounts are tombstoned (blocked or deleted) but their store subscription is still
					live. Pendi cannot cancel a store subscription – the person keeps being charged until they
					cancel it in the App Store / Google Play. Reach out, or refund from the store dashboard.
				</p>
				{#if v.truncated.storeSubOnBlock}
					<p class="text-xs font-medium text-amber-600 dark:text-amber-400">
						Showing the first 500 store subscriptions by most recent update – the list may be
						incomplete.
					</p>
				{/if}
				{#if v.storeSubOnBlock.length === 0}
					<p class="text-sm text-muted-foreground">No store subscriptions outliving a block.</p>
				{:else}
					<div class="overflow-x-auto rounded-lg ring-1 ring-border">
						<Table.Root>
							<Table.Header>
								<Table.Row class="bg-muted/40">
									<Table.Head>User</Table.Head>
									<Table.Head>Tombstone</Table.Head>
									<Table.Head>Store sub</Table.Head>
									<Table.Head>Runs until</Table.Head>
								</Table.Row>
							</Table.Header>
							<Table.Body>
								{#each v.storeSubOnBlock as s (s.userId)}
									<Table.Row>
										<Table.Cell>
											<a class="text-primary hover:underline" href={userHref(s.userId)}>
												{s.email || s.name || s.userId}
											</a>
										</Table.Cell>
										<Table.Cell>
											<Badge variant="secondary" class="text-destructive">
												{s.tombstoneStatus || 'tombstoned'}
											</Badge>
										</Table.Cell>
										<Table.Cell>
											<span class="flex items-center gap-1.5">
												<Badge variant="outline" class="capitalize">{s.rcStatus}</Badge>
												{#if s.store}
													<span class="text-xs text-muted-foreground">{s.store}</span>
												{/if}
											</span>
										</Table.Cell>
										<Table.Cell class="text-sm">{fmtDate(s.expiresAt)}</Table.Cell>
									</Table.Row>
								{/each}
							</Table.Body>
						</Table.Root>
					</div>
				{/if}
			</div>
		</section>

		<!-- Stuck deletion cancels -->
		<section class="rounded-xl bg-card ring-1 ring-border">
			<div class="flex items-center gap-2 border-b px-4 py-3">
				<CircleSlash class="size-4 text-muted-foreground" />
				<h2 class="text-sm font-semibold">Stuck deletion cancels</h2>
				<Badge variant={v.stuckTombstones.length ? 'destructive' : 'secondary'}>
					{v.stuckTombstones.length}
				</Badge>
			</div>
			<div class="space-y-3 p-4">
				<p class="text-xs text-muted-foreground">
					Provider cancellations that stopped making progress after an account was deleted – the
					person may still be billed. Cancel these manually in the provider dashboard; the full
					queue lives in
					<a class="text-primary hover:underline" href="/billing/internals?tab=tombstones"
						>Internals → Cancel tombstones</a
					>.
				</p>
				{#if v.truncated.stuckTombstones}
					<p class="text-xs font-medium text-amber-600 dark:text-amber-400">
						Showing the first 1000 stuck entries by most recent update – the list may be incomplete.
						The Overview's stuck count covers everything.
					</p>
				{/if}
				{#if v.stuckTombstones.length === 0}
					<p class="text-sm text-muted-foreground">Nothing stuck in the cancel queue.</p>
				{:else}
					<div class="overflow-x-auto rounded-lg ring-1 ring-border">
						<Table.Root>
							<Table.Header>
								<Table.Row class="bg-muted/40">
									<Table.Head>User</Table.Head>
									<Table.Head>Status</Table.Head>
									<Table.Head>Provider</Table.Head>
									<Table.Head class="text-right">Attempts</Table.Head>
									<Table.Head>Last error</Table.Head>
									<Table.Head>Updated</Table.Head>
								</Table.Row>
							</Table.Header>
							<Table.Body>
								{#each v.stuckTombstones as t (t.userId)}
									<Table.Row>
										<Table.Cell class="font-mono text-xs">{t.userId}</Table.Cell>
										<Table.Cell>
											<Badge
												variant="secondary"
												class={t.status === 'abandoned' ? 'text-destructive' : ''}
											>
												{t.status}
											</Badge>
										</Table.Cell>
										<Table.Cell class="text-sm">
											{t.provider ?? (t.hadProviders.join(' + ') || '—')}
										</Table.Cell>
										<Table.Cell class="text-right tabular-nums">{t.attempts}</Table.Cell>
										<Table.Cell class="max-w-64 truncate text-xs text-muted-foreground">
											{t.lastError ?? '—'}
										</Table.Cell>
										<Table.Cell class="text-sm">{fmtDate(t.updatedAt)}</Table.Cell>
									</Table.Row>
								{/each}
							</Table.Body>
						</Table.Root>
					</div>
				{/if}
			</div>
		</section>

		<!-- Orphaned revocations -->
		<section class="rounded-xl bg-card ring-1 ring-border">
			<div class="flex items-center gap-2 border-b px-4 py-3">
				<CircleAlert class="size-4 text-muted-foreground" />
				<h2 class="text-sm font-semibold">Orphaned revocations</h2>
				<Badge variant={v.orphaned.some((o) => !o.acknowledgedAt) ? 'destructive' : 'secondary'}>
					{v.orphaned.filter((o) => !o.acknowledgedAt).length}
				</Badge>
			</div>
			<div class="space-y-3 p-4">
				<p class="text-xs text-muted-foreground">
					A refund or dispute moved money, but the user couldn't be resolved – no entitlement was
					revoked. Investigate in the provider dashboard, then acknowledge.
				</p>
				{#if v.orphaned.length === 0}
					<p class="text-sm text-muted-foreground">No orphaned revocations recorded.</p>
				{:else}
					<div class="overflow-x-auto rounded-lg ring-1 ring-border">
						<Table.Root>
							<Table.Header>
								<Table.Row class="bg-muted/40">
									<Table.Head>Kind</Table.Head>
									<Table.Head>Provider</Table.Head>
									<Table.Head>Detail</Table.Head>
									<Table.Head>First seen</Table.Head>
									<Table.Head class="text-right">Ack</Table.Head>
								</Table.Row>
							</Table.Header>
							<Table.Body>
								{#each v.orphaned as o (o.id)}
									<Table.Row class={o.acknowledgedAt ? 'opacity-60' : ''}>
										<Table.Cell><Badge variant="secondary">{o.kind}</Badge></Table.Cell>
										<Table.Cell class="text-sm">{o.provider ?? '—'}</Table.Cell>
										<Table.Cell class="max-w-80 truncate text-xs text-muted-foreground">
											{o.detail ?? o.eventId ?? '—'}
										</Table.Cell>
										<Table.Cell class="text-sm">{fmtDate(o.at)}</Table.Cell>
										<Table.Cell class="text-right">
											{#if o.acknowledgedAt}
												<span class="text-xs text-muted-foreground">
													Acked {fmtDate(o.acknowledgedAt)}{o.acknowledgedBy
														? ` by ${o.acknowledgedBy}`
														: ''}
												</span>
											{:else}
												<Button
													variant="outline"
													size="sm"
													disabled={acting}
													onclick={() => ack(o.id)}
												>
													Acknowledge
												</Button>
											{/if}
										</Table.Cell>
									</Table.Row>
								{/each}
							</Table.Body>
						</Table.Root>
					</div>
				{/if}
			</div>
		</section>

		<!-- Config health -->
		<section class="rounded-xl bg-card ring-1 ring-border">
			<div class="flex items-center gap-2 border-b px-4 py-3">
				<Wrench class="size-4 text-muted-foreground" />
				<h2 class="text-sm font-semibold">Config health</h2>
			</div>
			<ul class="divide-y">
				{#each [{ label: 'RevenueCat webhook auth (REVENUECAT_WEBHOOK_AUTH)', ok: v.config.rcWebhookAuth, missing: 'Unset – every RevenueCat webhook is rejected (401), so store renewals/cancellations/refunds only land via reconcile pulls.' }, { label: 'App Store (iOS) product id', ok: !!v.config.storeProductIds?.ios, missing: 'Unset – iOS clients cannot load the product. Set it under Plans.' }, { label: 'Play Store (Android) product id', ok: !!v.config.storeProductIds?.android, missing: 'Unset – Android clients cannot load the product. Set it under Plans.' }] as c (c.label)}
					<li class="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
						<span>{c.label}</span>
						{#if c.ok}
							<span class="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
								<CircleCheck class="size-4" /> Configured
							</span>
						{:else}
							<span class="flex items-center gap-1.5 text-destructive">
								<CircleAlert class="size-4" />
								{c.missing}
							</span>
						{/if}
					</li>
				{/each}
			</ul>
		</section>

		<!-- Webhook health: is each provider's delivery pipe alive? A stale/absent
		     timestamp while subs are live means a broken/mis-configured dashboard
		     webhook (e.g. RC not delivering sandbox events). -->
		<section class="rounded-xl bg-card ring-1 ring-border">
			<div class="flex items-center gap-2 border-b px-4 py-3">
				<Wrench class="size-4 text-muted-foreground" />
				<h2 class="text-sm font-semibold">Webhook health</h2>
			</div>
			<ul class="divide-y">
				{#each v.webhooks as w (w.provider)}
					<li class="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
						<span>{webhookLabel(w.provider)}</span>
						{#if w.stale}
							<span
								class="flex items-center gap-1.5 text-right text-destructive"
								title={webhookHint(w.provider)}
							>
								<CircleAlert class="size-4 shrink-0" /> Last: {relTime(w.lastWebhookAt)} — check dashboard
							</span>
						{:else if w.lastWebhookAt}
							<span class="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
								<CircleCheck class="size-4" /> Last: {relTime(w.lastWebhookAt)}
							</span>
						{:else}
							<span class="flex items-center gap-1.5 text-muted-foreground">
								<CircleSlash class="size-4" /> None received yet
							</span>
						{/if}
					</li>
				{/each}
			</ul>
		</section>
	{/if}
</div>

<ConfirmDialog
	bind:open={confirmOpen}
	title="Cancel web subscription at period end"
	description={`Cancels ${pending?.email || 'this user'}'s web (Dodo) subscription when the current period ends. They keep everything they paid for, no refund is issued, and the store subscription becomes their single billing method.`}
	confirmLabel="Cancel web sub"
	loading={acting}
	onConfirm={confirmCancelWeb}
/>
