<script lang="ts">
	import { toast } from 'svelte-sonner';
	import { Button } from '@pendi/ui/button';
	import { Input } from '@pendi/ui/input';
	import { Label } from '@pendi/ui/label';
	import { Switch } from '@pendi/ui/switch';
	import { Badge } from '@pendi/ui/badge';
	import { Textarea } from '@pendi/ui/textarea';
	import * as Select from '@pendi/ui/select';
	import {
		Gift,
		FileText,
		ZapOff,
		CircleSlash,
		Undo2,
		RefreshCw,
		RotateCcw,
		ShieldAlert,
		ShieldCheck,
		FlaskConical
	} from '@lucide/svelte';
	import { isSourceActive } from '@pendi/types';
	import { adminApi, AdminApiError, type UserBillingView } from '$lib/admin-client';
	import { fmtDate } from '$lib/format';
	import ConfirmDialog from './confirm-dialog.svelte';
	import BillingTimeline from './billing-timeline.svelte';

	let {
		userId,
		view = $bindable(null),
		showIdentity = true
	}: {
		/** User id (or email — the read endpoint resolves both). */
		userId: string;
		/** The loaded billing view; bindable so a host page can read it. */
		view?: UserBillingView | null;
		/** Hide the name/email/id header when the host page already shows it. */
		showIdentity?: boolean;
	} = $props();

	const errMsg = (e: unknown) =>
		e instanceof AdminApiError || e instanceof Error ? e.message : 'Something went wrong';

	/** Whether the STORE (RevenueCat) source is still live right now — store
	 *  billing only the user can stop, so the panel must never imply otherwise. */
	const rcActive = (v: UserBillingView | null) =>
		!!v && isSourceActive(v.subscription?.sources?.rc ?? null, Date.now());

	let loading = $state(false);
	let loadError = $state<string | null>(null);
	// Bumped after any load/mutation so the embedded timeline refetches its first
	// page (in addition to its own live-billing subscription).
	let timelineReload = $state(0);
	let compKind = $state('free_forever');
	let compDays = $state('30');
	let noteText = $state('');
	let acting = $state(false);

	// Enforcement actions
	let cancelMode = $state<'immediate' | 'period_end'>('immediate');
	let resyncProvider = $state<'dodo' | 'rc'>('dodo');
	let refundAmount = $state('');
	let refundReason = $state('');
	let banAccount = $state(false);
	let blockReason = $state('');

	// Confirm gate (shadcn Dialog via ConfirmDialog — never a browser confirm)
	let confirmOpen = $state(false);
	let confirmTitle = $state('');
	let confirmDesc = $state('');
	let confirmLabel = $state('Confirm');
	let confirmDanger = $state(true);
	let pendingRun: (() => Promise<void>) | null = null;

	$effect(() => {
		void userId;
		void reload();
	});

	// Resync is available for EITHER provider regardless of stored sources —
	// reconcile pulls live provider state by userId, so it can heal a first store
	// purchase that never wrote a source yet (the exact case a recycled account
	// hits). So we do NOT repoint the selector to an existing slot: that would
	// fight an operator picking RevenueCat when only an (expired) Dodo subId
	// lingers. Default stays 'dodo'; the operator chooses.

	async function reload() {
		if (!userId) return;
		loading = true;
		loadError = null;
		try {
			view = await adminApi.userBilling(userId);
			timelineReload++;
		} catch (e) {
			view = null;
			loadError = errMsg(e);
		} finally {
			loading = false;
		}
	}

	async function grantComp() {
		if (!view) return;
		const body: { kind: string; days?: number; note?: string } = { kind: compKind };
		if (compKind === 'free_days') {
			const d = Number(compDays);
			if (!Number.isFinite(d) || d <= 0) {
				toast.error('Enter a number of days.');
				return;
			}
			body.days = Math.trunc(d);
		}
		acting = true;
		try {
			await adminApi.grantComp(view.user.id, body);
			toast.success('Comp access granted');
			await reload();
		} catch (e) {
			toast.error(errMsg(e));
		} finally {
			acting = false;
		}
	}

	async function revokeComp() {
		if (!view) return;
		acting = true;
		try {
			await adminApi.revokeComp(view.user.id);
			toast.success('Comp access revoked');
			await reload();
		} catch (e) {
			toast.error(errMsg(e));
		} finally {
			acting = false;
		}
	}

	async function saveNote() {
		if (!view || !noteText.trim()) return;
		acting = true;
		try {
			await adminApi.addBillingNote(view.user.id, noteText.trim());
			noteText = '';
			timelineReload++;
			toast.success('Note logged to the audit trail');
		} catch (e) {
			toast.error(errMsg(e));
		} finally {
			acting = false;
		}
	}

	function ask(
		title: string,
		description: string,
		label: string,
		run: () => Promise<void>,
		danger = true
	) {
		confirmTitle = title;
		confirmDesc = description;
		confirmLabel = label;
		confirmDanger = danger;
		pendingRun = run;
		confirmOpen = true;
	}

	async function confirmYes() {
		const run = pendingRun;
		pendingRun = null;
		confirmOpen = false;
		if (run) await run();
	}

	// Each action returns the refreshed billing view, so update it in place.
	async function runAction(fn: () => Promise<UserBillingView>, ok: string) {
		acting = true;
		try {
			view = await fn();
			timelineReload++;
			toast.success(ok);
		} catch (e) {
			toast.error(errMsg(e));
		} finally {
			acting = false;
		}
	}

	// Cancel-only variant: on a STORE-ONLY live sub the server changes what it
	// can (immediate mode still cuts local access, and audits it) and then
	// throws an honest "store subscriptions cancel only in the store"
	// BadRequest with a machine-readable code — state MAY have changed, so
	// surface it as info and reload rather than as a failure. Matched on the
	// code, never a blanket 400: any other 400 is a real error. (A true
	// duplicate no longer throws — the web cancel succeeds and is audited.)
	async function runCancelAction(fn: () => Promise<UserBillingView>, ok: string) {
		acting = true;
		try {
			view = await fn();
			timelineReload++;
			toast.success(ok);
		} catch (e) {
			if (e instanceof AdminApiError && e.code === 'STORE_CANCEL_UNAVAILABLE') {
				toast.message(e.message);
				await reload();
			} else {
				toast.error(errMsg(e));
			}
		} finally {
			acting = false;
		}
	}

	function askDisableAi() {
		if (!view) return;
		const id = view.user.id;
		ask(
			'Disable AI now',
			'Immediately puts the account into the no-AI state. Billing is left untouched; use Cancel to also stop charges.',
			'Disable AI',
			() => runAction(() => adminApi.disableAi(id), 'AI disabled')
		);
	}

	function askCancel() {
		if (!view) return;
		const id = view.user.id;
		const mode = cancelMode;
		const storeNote = rcActive(view)
			? ' This account has a live STORE subscription – we cannot cancel a store subscription for them; the user keeps being billed until they cancel it in the App Store / Google Play.'
			: '';
		ask(
			mode === 'immediate' ? 'Cancel subscription now' : 'Cancel at period end',
			(mode === 'immediate'
				? 'Cancels any web (Dodo) subscription at the provider AND ends AI access immediately.'
				: 'Cancels any web (Dodo) subscription at the provider; AI access stays until the current period ends.') +
				storeNote,
			'Cancel subscription',
			() => runCancelAction(() => adminApi.cancelSub(id, mode), 'Subscription cancelled')
		);
	}

	function askRefund() {
		if (!view) return;
		const id = view.user.id;
		let amount: number | undefined;
		// A `type="number"` input binds as a number (or null when blank), so coerce
		// before the emptiness test — `.trim()` on a number would throw.
		const refundAmountRaw = String(refundAmount ?? '').trim();
		if (refundAmountRaw) {
			const n = Math.trunc(Number(refundAmountRaw));
			if (!Number.isFinite(n) || n <= 0) {
				toast.error(
					'Enter a valid amount in minor units (e.g. 500 = $5.00), or leave blank for a full refund.'
				);
				return;
			}
			amount = n;
		}
		const reason = refundReason.trim() || undefined;
		ask(
			'Refund latest charge',
			amount != null
				? `Refunds ${amount} (minor units) of the latest Dodo charge and ends AI access.`
				: 'Refunds the latest Dodo charge in full and ends AI access.',
			'Issue refund',
			() => runAction(() => adminApi.refundSub(id, { amount, reason }), 'Refund issued')
		);
	}

	function askResync() {
		if (!view) return;
		const id = view.user.id;
		const provider = resyncProvider;
		ask(
			'Resync from provider',
			`Re-pulls the live ${provider === 'dodo' ? 'Dodo' : 'RevenueCat'} state and re-runs the money-safe reconcile to heal a record that drifted from a missed webhook. A refunded or disputed source stays revoked.`,
			'Resync',
			() => runAction(() => adminApi.resyncProvider(id, provider), 'Resynced from provider'),
			false
		);
	}

	function askResetTrial() {
		if (!view) return;
		const id = view.user.id;
		ask(
			'Reset trial',
			"Wipes this identity's one-trial window so it can start a fresh free trial. Use for support goodwill or a window opened by mistake. Does not touch any active subscription.",
			'Reset trial',
			() => runAction(() => adminApi.resetTrial(id), 'Trial reset'),
			false
		);
	}

	function askSandboxToggle() {
		if (!view) return;
		const id = view.user.id;
		const allowing = !view.flags.sandboxTester;
		ask(
			allowing ? 'Allow sandbox purchases' : 'Remove sandbox tester',
			allowing
				? 'Lets SANDBOX store receipts (license testers, TestFlight) grant real entitlement in production for THIS user only. QA escape hatch – takes effect immediately, no redeploy. Remove it when testing wraps.'
				: 'Sandbox store receipts for this user go back to being dropped in production (the default isolation).',
			allowing ? 'Allow sandbox' : 'Remove',
			() =>
				runAction(
					() => adminApi.setSandboxTester(id, allowing),
					allowing ? 'Sandbox purchases allowed' : 'Sandbox allowance removed'
				),
			// Danger styling tracks RISK: allowing weakens prod isolation;
			// removing restores the safe default.
			allowing
		);
	}

	function askBlock() {
		if (!view) return;
		const id = view.user.id;
		const ban = banAccount;
		const reason = blockReason.trim() || undefined;
		ask(
			'Block for abuse',
			`Cancels + revokes access and deny-lists the account (bars re-signup)${ban ? ', and BANS sign-in' : ''}. Reversible with Unblock.`,
			'Block account',
			() => runAction(() => adminApi.blockUser(id, { banAccount: ban, reason }), 'Account blocked')
		);
	}

	function askUnblock() {
		if (!view) return;
		const id = view.user.id;
		ask(
			'Unblock account',
			'Clears the deny-list + abuse flag, lifts any sign-in ban, and re-grants access if a subscription is still active.',
			'Unblock',
			() => runAction(() => adminApi.unblockUser(id, { unban: true }), 'Account unblocked'),
			false
		);
	}
</script>

{#if loading && !view}
	<p class="text-sm text-muted-foreground">Loading billing…</p>
{:else if loadError}
	<p class="text-sm text-destructive">{loadError}</p>
{:else if view}
	{@const v = view}
	{@const hasDodo = !!v.subscription?.sources?.dodo?.subId}
	{@const hasRc = !!v.subscription?.sources?.rc?.subId}
	<div class="space-y-4 rounded-lg border bg-background p-4">
		<div class="flex flex-wrap items-center justify-between gap-2">
			{#if showIdentity}
				<div class="min-w-0">
					<p class="font-medium">{v.user.name || v.user.email || v.user.id}</p>
					{#if v.user.email}<p class="text-sm text-muted-foreground">{v.user.email}</p>{/if}
					<a
						href={`/users/${encodeURIComponent(v.user.id)}`}
						class="font-mono text-xs text-muted-foreground hover:text-foreground"
					>
						{v.user.id}
					</a>
				</div>
			{/if}
			<div class="flex flex-wrap items-center gap-1.5">
				<Badge variant="secondary" class="capitalize">{v.usage.tier}</Badge>
				{#if v.usage.status}<Badge variant="outline" class="capitalize">{v.usage.status}</Badge
					>{/if}
				<Badge
					variant="outline"
					class={v.usage.aiEntitled
						? 'gap-1.5 border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
						: 'gap-1.5 text-muted-foreground'}
				>
					<span
						class={`size-1.5 rounded-full ${v.usage.aiEntitled ? 'bg-emerald-500' : 'bg-muted-foreground/50'}`}
					></span>
					{v.usage.aiEntitled ? 'AI entitled' : 'AI off'}
				</Badge>
			</div>
		</div>

		<div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
			<div>
				<p class="text-xs text-muted-foreground">Tokens this period</p>
				<p class="text-lg font-semibold tabular-nums">
					{v.usage.tokensThisPeriod.toLocaleString()}<span class="text-sm text-muted-foreground"
						>{v.usage.tokenBudget != null
							? ` / ${v.usage.tokenBudget.toLocaleString()}`
							: ' / ∞'}</span
					>
				</p>
			</div>
			<div>
				<p class="text-xs text-muted-foreground">Tokens today</p>
				<p class="text-lg font-semibold tabular-nums">
					{v.usage.tokensToday.toLocaleString()}
				</p>
			</div>
			<div>
				<p class="text-xs text-muted-foreground">Window</p>
				<p class="text-sm">{v.usage.periodDays}d ({v.usage.sinceDay} → {v.usage.day})</p>
			</div>
			<div>
				<p class="text-xs text-muted-foreground">Burst / minute</p>
				<p class="text-sm tabular-nums">{v.usage.burstPerMinute}</p>
			</div>
		</div>

		{#if v.flags.trialConsumed || v.flags.abuse || v.flags.tombstoned}
			<div class="flex flex-wrap gap-1.5">
				{#if v.flags.trialConsumed}
					<Badge variant="secondary">trial consumed</Badge>
				{/if}
				{#if v.flags.abuse}
					<Badge variant="secondary" class="text-destructive">abuse flagged</Badge>
				{/if}
				{#if v.flags.tombstoned}
					<Badge variant="secondary" class="text-destructive">
						tombstoned{v.flags.tombstoneStatus ? ` (${v.flags.tombstoneStatus})` : ''}
					</Badge>
				{/if}
				{#if v.flags.tombstoned && rcActive(v)}
					<!-- Blocked, but the store keeps charging: only the USER can stop it. -->
					<Badge variant="destructive">store still billing</Badge>
				{/if}
			</div>
		{/if}

		{#if v.trial}
			<p class="text-xs text-muted-foreground">
				{#if v.trial.used}
					Free trial: <span class="font-medium text-foreground"
						>used {fmtDate(v.trial.consumedAt)}</span
					>{v.trial.eligible ? ' · window still open' : ''}
				{:else}
					Free trial: <span class="font-medium text-foreground">available</span>
				{/if}
			</p>
		{/if}

		<!-- Support -->
		<div class="space-y-2.5 border-t pt-4">
			<h3 class="text-[0.7rem] font-semibold tracking-wider text-muted-foreground uppercase">
				Support
			</h3>

			<!-- Complimentary access -->
			<div class="rounded-lg border p-4">
				<div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
					<div class="flex items-start gap-3">
						<div
							class="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md border bg-muted/40"
						>
							<Gift class="size-4 text-muted-foreground" />
						</div>
						<div class="space-y-0.5">
							<p class="text-sm leading-none font-medium">Complimentary access</p>
							<p class="text-xs text-muted-foreground">
								Grant free AI, forever or for a set number of days.
							</p>
						</div>
					</div>
					<div class="flex flex-wrap items-end gap-2 sm:justify-end">
						<div class="space-y-1">
							<Label class="text-xs text-muted-foreground">Kind</Label>
							<Select.Root type="single" bind:value={compKind} disabled={acting}>
								<Select.Trigger class="h-9 w-36">
									{compKind === 'free_forever' ? 'Free forever' : 'Free days'}
								</Select.Trigger>
								<Select.Content>
									<Select.Item value="free_forever" label="Free forever" />
									<Select.Item value="free_days" label="Free days" />
								</Select.Content>
							</Select.Root>
						</div>
						{#if compKind === 'free_days'}
							<div class="space-y-1">
								<Label class="text-xs text-muted-foreground">Days</Label>
								<Input class="h-9 w-20" type="number" bind:value={compDays} disabled={acting} />
							</div>
						{/if}
						<Button size="sm" onclick={grantComp} disabled={acting}>Grant</Button>
						{#if v.subscription?.sources?.comp}
							<Button variant="outline" size="sm" onclick={revokeComp} disabled={acting}>
								Revoke
							</Button>
						{/if}
					</div>
				</div>
			</div>

			<!-- Audit note -->
			<div class="space-y-3 rounded-lg border p-4">
				<div class="flex items-start gap-3">
					<div
						class="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md border bg-muted/40"
					>
						<FileText class="size-4 text-muted-foreground" />
					</div>
					<div class="space-y-0.5">
						<p class="text-sm leading-none font-medium">Audit note</p>
						<p class="text-xs text-muted-foreground">
							A private note saved to the audit log. Changes nothing on the account.
						</p>
					</div>
				</div>
				<div class="flex flex-col gap-2 sm:flex-row sm:items-end">
					<Textarea
						bind:value={noteText}
						rows={2}
						placeholder="e.g. refund issued in Dodo dashboard"
						disabled={acting}
						class="flex-1"
					/>
					<Button
						variant="outline"
						size="sm"
						onclick={saveNote}
						disabled={acting || !noteText.trim()}
					>
						Log note
					</Button>
				</div>
			</div>
		</div>

		<!-- Subscription -->
		<div class="space-y-2.5 border-t pt-4">
			<h3 class="text-[0.7rem] font-semibold tracking-wider text-muted-foreground uppercase">
				Subscription
			</h3>

			<!-- Resync from provider -->
			<div class="rounded-lg border p-4">
				<div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
					<div class="flex items-start gap-3">
						<div
							class="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md border bg-muted/40"
						>
							<RefreshCw class="size-4 text-muted-foreground" />
						</div>
						<div class="space-y-0.5">
							<p class="text-sm leading-none font-medium">Resync from provider</p>
							<p class="text-xs text-muted-foreground">
								Re-pull the live provider state and reconcile, to heal a record that drifted from a
								missed webhook, or a first store purchase that never landed. Never re-grants a
								refunded account. Available for either provider even with no stored source yet.
							</p>
						</div>
					</div>
					<div class="flex flex-wrap items-end gap-2 sm:justify-end">
						<Select.Root type="single" bind:value={resyncProvider} disabled={acting}>
							<Select.Trigger class="h-9 w-32">
								{resyncProvider === 'dodo' ? 'Dodo' : 'RevenueCat'}
							</Select.Trigger>
							<Select.Content>
								<Select.Item value="dodo" label="Dodo" />
								<Select.Item value="rc" label="RevenueCat" />
							</Select.Content>
						</Select.Root>
						<Button variant="outline" size="sm" onclick={askResync} disabled={acting}>
							Resync
						</Button>
					</div>
				</div>
			</div>

			<!-- Reset trial (clears the identity's one-trial window) -->
			<div class="rounded-lg border p-4">
				<div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
					<div class="flex items-start gap-3">
						<div
							class="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md border bg-muted/40"
						>
							<RotateCcw class="size-4 text-muted-foreground" />
						</div>
						<div class="space-y-0.5">
							<p class="text-sm leading-none font-medium">Reset trial</p>
							<p class="text-xs text-muted-foreground">
								Clears this identity's one-trial window so it can start a fresh free trial. Support
								goodwill or a window opened by mistake. Leaves any active subscription untouched.
							</p>
						</div>
					</div>
					<div class="flex items-end sm:justify-end">
						<Button
							variant="outline"
							size="sm"
							onclick={askResetTrial}
							disabled={acting || !v.flags.trialConsumed}
						>
							Reset trial
						</Button>
					</div>
				</div>
			</div>

			<!-- Sandbox tester (runtime allowlist for prod sandbox receipts) -->
			<div class="rounded-lg border p-4">
				<div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
					<div class="flex items-start gap-3">
						<div
							class="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md border bg-muted/40"
						>
							<FlaskConical class="size-4 text-muted-foreground" />
						</div>
						<div class="space-y-0.5">
							<p class="text-sm leading-none font-medium">
								Sandbox testing
								{#if v.flags.sandboxTester}
									<Badge variant="secondary" class="ml-1 align-middle">allowed</Badge>
								{/if}
							</p>
							<p class="text-xs text-muted-foreground">
								While allowed, this user's SANDBOX store purchases (license testers, TestFlight)
								grant real entitlement in production. Takes effect immediately – no redeploy. Remove
								when testing wraps. Deploy-time env testers (BILLING_SANDBOX_USER_IDS) are not
								reflected here.
							</p>
						</div>
					</div>
					<div class="flex items-end sm:justify-end">
						<Button
							variant={v.flags.sandboxTester ? 'outline' : 'destructive'}
							size="sm"
							onclick={askSandboxToggle}
							disabled={acting}
						>
							{v.flags.sandboxTester ? 'Remove' : 'Allow sandbox'}
						</Button>
					</div>
				</div>
			</div>

			<!-- Disable AI now -->
			<div class="rounded-lg border p-4">
				<div class="flex items-center justify-between gap-3">
					<div class="flex items-start gap-3">
						<div
							class="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md border bg-muted/40"
						>
							<ZapOff class="size-4 text-muted-foreground" />
						</div>
						<div class="space-y-0.5">
							<p class="text-sm leading-none font-medium">Disable AI now</p>
							<p class="text-xs text-muted-foreground">
								Revoke AI access immediately. The subscription is left untouched, so this is
								reversible.
							</p>
						</div>
					</div>
					<Button
						variant="outline"
						size="sm"
						onclick={askDisableAi}
						disabled={acting || !v.usage.aiEntitled}
					>
						Disable AI
					</Button>
				</div>
			</div>

			<!-- Cancel subscription -->
			<div class="rounded-lg border p-4">
				<div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
					<div class="flex items-start gap-3">
						<div
							class="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md border bg-muted/40"
						>
							<CircleSlash class="size-4 text-muted-foreground" />
						</div>
						<div class="space-y-0.5">
							<p class="text-sm leading-none font-medium">Cancel subscription</p>
							<p class="text-xs text-muted-foreground">
								End the plan now, or let it run until the period ends.
							</p>
						</div>
					</div>
					<div class="flex flex-wrap items-end gap-2 sm:justify-end">
						<Select.Root type="single" bind:value={cancelMode} disabled={acting}>
							<Select.Trigger class="h-9 w-40">
								{cancelMode === 'immediate' ? 'Immediately' : 'At period end'}
							</Select.Trigger>
							<Select.Content>
								<Select.Item value="immediate" label="Immediately" />
								<Select.Item value="period_end" label="At period end" />
							</Select.Content>
						</Select.Root>
						<Button
							variant={cancelMode === 'immediate' ? 'destructive' : 'outline'}
							size="sm"
							onclick={askCancel}
							disabled={acting || !(hasDodo || hasRc)}
						>
							Cancel
						</Button>
					</div>
				</div>
			</div>

			<!-- Refund -->
			<div class="space-y-3 rounded-lg border p-4">
				<div class="flex items-start gap-3">
					<div
						class="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md border bg-muted/40"
					>
						<Undo2 class="size-4 text-muted-foreground" />
					</div>
					<div class="space-y-0.5">
						<p class="text-sm leading-none font-medium">Refund</p>
						<p class="text-xs text-muted-foreground">
							Refund the latest Dodo charge and end AI access. A refund does not flag the account
							for abuse.
						</p>
					</div>
				</div>
				{#if hasRc && !hasDodo}
					<p
						class="rounded-md border border-dashed bg-muted/30 px-3 py-2 text-xs text-muted-foreground"
					>
						Store subscription: refunds must be issued in the App Store or Google Play.
					</p>
				{:else}
					<div class="flex flex-wrap items-end gap-2">
						<div class="space-y-1">
							<Label class="text-xs text-muted-foreground">Amount (minor units)</Label>
							<Input
								class="h-9 w-40"
								type="number"
								placeholder="blank = full refund"
								bind:value={refundAmount}
								disabled={acting || !hasDodo}
							/>
						</div>
						<div class="min-w-40 flex-1 space-y-1">
							<Label class="text-xs text-muted-foreground">Reason (optional)</Label>
							<Input
								class="h-9"
								bind:value={refundReason}
								disabled={acting || !hasDodo}
								placeholder="e.g. duplicate charge"
							/>
						</div>
						<Button variant="outline" size="sm" onclick={askRefund} disabled={acting || !hasDodo}>
							Refund
						</Button>
					</div>
				{/if}
			</div>
		</div>

		<!-- Danger zone -->
		<div class="space-y-2.5 border-t pt-4">
			<h3 class="text-[0.7rem] font-semibold tracking-wider text-destructive/80 uppercase">
				Danger zone
			</h3>
			<div class="space-y-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4">
				<div class="flex items-start gap-3">
					<div
						class="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md border border-destructive/30 bg-destructive/10"
					>
						{#if v.flags.tombstoned}
							<ShieldCheck class="size-4 text-destructive" />
						{:else}
							<ShieldAlert class="size-4 text-destructive" />
						{/if}
					</div>
					<div class="space-y-0.5">
						<p class="text-sm leading-none font-medium">
							{v.flags.tombstoned ? 'Blocked for abuse' : 'Block for abuse'}
						</p>
						<p class="text-xs text-muted-foreground">
							{v.flags.tombstoned
								? 'This account is on the deny-list. Unblock to clear the block and the abuse flag (use Reset trial above to also restore the free trial).'
								: 'Cancel, cut off AI now, and bar re-subscribe. Optionally ban sign-in entirely.'}
						</p>
					</div>
				</div>
				{#if v.flags.tombstoned}
					<div class="flex justify-end">
						<Button variant="outline" size="sm" onclick={askUnblock} disabled={acting}>
							Unblock account
						</Button>
					</div>
				{:else}
					<div class="flex flex-col gap-2 sm:flex-row sm:items-end">
						<div class="flex-1 space-y-1">
							<Label class="text-xs text-muted-foreground">Reason</Label>
							<Input
								class="h-9 bg-background"
								bind:value={blockReason}
								disabled={acting}
								placeholder="e.g. chargeback fraud"
							/>
						</div>
						<label class="flex h-9 items-center gap-2 text-sm text-muted-foreground">
							<Switch bind:checked={banAccount} disabled={acting} />
							Also ban sign-in
						</label>
						<Button variant="destructive" size="sm" onclick={askBlock} disabled={acting}>
							Block for abuse
						</Button>
					</div>
				{/if}
			</div>
		</div>

		<!-- Timeline (#131) — normalized event history (provider + admin actions) -->
		<div class="space-y-2.5 border-t pt-4">
			<h3 class="text-[0.7rem] font-semibold tracking-wider text-muted-foreground uppercase">
				Timeline
			</h3>
			<p class="text-xs text-muted-foreground">
				Normalized history of every purchase, renewal, cancellation, refund, and support action for
				this account. Reconciles and updates live.
			</p>
			<BillingTimeline userId={v.user.id} reloadKey={timelineReload} />
		</div>
	</div>
{/if}

<ConfirmDialog
	bind:open={confirmOpen}
	title={confirmTitle}
	description={confirmDesc}
	{confirmLabel}
	destructive={confirmDanger}
	loading={acting}
	onConfirm={confirmYes}
/>
