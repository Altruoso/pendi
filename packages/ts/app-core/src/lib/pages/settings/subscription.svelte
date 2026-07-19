<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import type { PublicBillingConfig } from '@pendi/types';
	import { CreditCard, Mail, TriangleAlert, Sparkles } from '@lucide/svelte';
	import { Button } from '@pendi/ui/button';
	import { api } from '$lib/api.js';
	import { runtime } from '$lib/runtime.js';
	import {
		subscription,
		openBillingPortal,
		formatBillingPrice,
		formatPerDayPrice,
		billingIntervalShort
	} from '$lib/subscription.svelte.js';
	import { isStoreClient } from '$lib/store-purchase.js';
	import { manageAffordance } from '$lib/manage-routing.js';
	import AiUpsell from '$lib/components/billing/ai-upsell.svelte';

	// The user-facing billing home. Read/manage the same one-record entitlement the
	// whole app reads. Standalone modes (on-device / BYOK) have nothing to bill, so
	// this degrades to a plain note. AI is a feature, never a gate: an unentitled
	// hosted user sees the warm upsell, never a dead end.
	const local = $derived(runtime.mode() === 'on-device' || runtime.mode() === 'byok');

	let config = $state<PublicBillingConfig | null>(null);
	let emailing = $state(false);
	let opening = $state(false);
	let managing = $state(false);

	// Which store THIS device buys through (undefined off mobile). When it matches
	// `manageOn`, the store's own manage sheet is the one in-app management
	// affordance allowed under anti-steering — a sub owned by the OTHER platform
	// stays text-only guidance.
	let devicePlatform = $state<'ios' | 'android' | undefined>(undefined);

	onMount(() => {
		void subscription.hydrate();
		void runtime
			.iap()
			?.isSupported()
			.then((s) => {
				if (s.supported && s.platform !== 'unsupported') devicePlatform = s.platform;
			})
			.catch(() => undefined);
		if (!local)
			api
				.getPublicBillingConfig()
				.then((c) => (config = c))
				.catch(() => {
					/* price line just stays hidden */
				});
	});

	function fmt(iso?: string): string {
		if (!iso) return '';
		const t = Date.parse(iso);
		if (Number.isNaN(t)) return '';
		return new Intl.DateTimeFormat(undefined, {
			month: 'short',
			day: 'numeric',
			year: 'numeric'
		}).format(t);
	}

	const tierLabel = $derived(
		subscription.tier === 'trial'
			? 'Free trial'
			: subscription.tier === 'comp'
				? 'Complimentary access'
				: subscription.tier === 'paid'
					? 'Pendi AI'
					: 'Free'
	);

	const statusLine = $derived.by(() => {
		const s = subscription;
		if (s.tier === 'comp') {
			// Comp + a still-live paid method can coexist (a promo/reviewer code on
			// top of a real sub) — say so, or the user forgets they are still billed.
			// Detected via manageOn: comp PRECEDENCE masks the paid source in the
			// DTO (source: 'comp' → hasActivePaidSource is provably false here),
			// while deriveMgmt reads dodo/rc unmasked — the same signal the manage
			// sections below key off, so "manage or cancel it below" stays true.
			return s.manageOn !== 'none'
				? 'Pendi AI is on, on the house. Your paid subscription still bills separately – manage or cancel it below.'
				: 'Pendi AI is on, on the house.';
		}
		// Source-aware grace copy: a store subscriber has no card on file with
		// Pendi — pointing them at "your card" contradicts the amber
		// billingWarning right below, which correctly routes to the store.
		if (s.status === 'grace') {
			return s.manageOn === 'ios'
				? 'There is a payment issue with your App Store subscription.'
				: s.manageOn === 'android'
					? 'There is a payment issue with your Google Play subscription.'
					: 'There is a payment issue. Update your card to keep Pendi AI.';
		}
		// A scheduled cancellation outranks the trial/renews lines: any provider's
		// `canceled` status (or Dodo's explicit flag) means "ends at period close".
		if (s.status === 'canceled' || s.cancelAtPeriodEnd)
			return s.expiresAt
				? `Set to cancel ${fmt(s.expiresAt)}. You keep Pendi AI until then.`
				: 'Set to cancel at the end of this period. You keep Pendi AI until then.';
		if (s.tier === 'trial')
			return s.trialEndsAt
				? `Free trial ends ${fmt(s.trialEndsAt)}.`
				: 'Your free trial is active.';
		return s.expiresAt ? `Renews ${fmt(s.expiresAt)}.` : 'Pendi AI is on.';
	});

	// Only the TRIAL tier converts to a paid charge, so "then $X/mo" is true only
	// there. Comp (complimentary/forever) never pays, and a paid user is already
	// paying — neither should show the suffix.
	const priceSuffix = $derived(
		subscription.tier === 'trial' && config?.enabled
			? `, then about ${formatPerDayPrice(config.price)} a day (${formatBillingPrice(config.price)}/${billingIntervalShort(config.price)})`
			: ''
	);

	const webManaged = $derived(subscription.manageOn === 'web');
	const storeManaged = $derived(
		subscription.manageOn === 'ios' || subscription.manageOn === 'android'
	);
	// The sub belongs to THIS device's store → the bridge can open the store's
	// own manage/cancel sheet right here (the sole allowed in-app affordance).
	const storeManageable = $derived(storeManaged && devicePlatform === subscription.manageOn);
	const storeText = $derived(
		subscription.manageOn === 'ios'
			? 'Manage or cancel in the App Store: open Settings, tap your name, then Subscriptions.'
			: 'Manage or cancel in Google Play: open the Play Store, tap your profile, then Payments & subscriptions.'
	);
	// A WEB client may LINK OUT to the store's account subscriptions page (the
	// anti-steering rule binds store apps, not the web); a store client looking
	// at the OTHER store's sub stays text-only guidance.
	const storeAccountUrl = $derived.by(() => {
		if (isStoreClient()) return undefined;
		const a = manageAffordance('web', subscription.manageOn);
		return a.kind === 'store-link' ? a.url : undefined;
	});

	async function portal() {
		opening = true;
		try {
			await openBillingPortal();
		} catch (e) {
			toast.error((e as Error).message || 'Could not open the billing portal.');
		} finally {
			opening = false;
		}
	}

	async function emailLink() {
		emailing = true;
		try {
			const r = await api.sendManagementLink('update_card');
			if (r.sent) toast.success('We emailed you a secure link to manage your subscription.');
			else toast.error('We could not send a management link right now.');
		} catch {
			toast.error('We could not send a management link right now.');
		} finally {
			emailing = false;
		}
	}

	/** Open the store's own manage/cancel surface (StoreKit sheet / Play). */
	async function manageInStore() {
		managing = true;
		try {
			await runtime.iap()?.manageSubscriptions();
		} catch {
			toast.error('Could not open the store subscription settings.');
		} finally {
			managing = false;
		}
	}
</script>

<header class="mb-8 space-y-1">
	<h1 class="font-display text-2xl font-semibold tracking-tight">Subscription</h1>
	<p class="text-sm text-muted-foreground">Your Pendi AI plan, billing, and access codes.</p>
</header>

{#if local}
	<div class="flex items-start gap-3 rounded-xl border p-4">
		<span class="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted">
			<Sparkles class="size-5" />
		</span>
		<div class="min-w-0">
			<p class="font-medium">Nothing to bill</p>
			<p class="text-sm text-muted-foreground">
				Pendi AI runs on your device or your own key here, so there is no subscription. Everything
				stays yours.
			</p>
		</div>
	</div>
{:else if !subscription.loaded}
	<div class="rounded-xl border p-4 text-sm text-muted-foreground">Loading your plan…</div>
{:else if !subscription.aiEntitled}
	<div class="space-y-4">
		<!-- Where the user stands today, before any pitch — mirrors the entitled
		     plan card's structure, in neutral tones. -->
		<div class="rounded-xl border p-4">
			<div class="flex items-center gap-3">
				<span class="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted">
					<CreditCard class="size-5" />
				</span>
				<div>
					<p class="font-medium">Free plan</p>
					<p class="text-sm text-muted-foreground">
						All of Pendi's planning, no AI. Nothing is billed.
					</p>
				</div>
			</div>
		</div>
		<div class="rounded-xl border p-6">
			<AiUpsell />
		</div>
	</div>
{:else}
	<div class="space-y-4">
		<!-- Plan card -->
		<div class="rounded-xl border p-4">
			<div class="flex items-center justify-between gap-3">
				<div class="flex items-center gap-3">
					<span class="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10">
						<CreditCard class="size-5 text-primary" />
					</span>
					<div>
						<p class="font-medium">{tierLabel}{priceSuffix}</p>
						<p class="text-sm text-muted-foreground">{statusLine}</p>
					</div>
				</div>
			</div>
		</div>

		{#if subscription.billingWarning}
			<div class="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4">
				<TriangleAlert class="mt-0.5 size-5 shrink-0 text-amber-600" />
				<p class="text-sm">{subscription.billingWarning}</p>
			</div>
		{/if}

		{#if subscription.duplicateBilling}
			<div class="rounded-xl border p-4 text-sm text-muted-foreground">
				It looks like you have more than one active subscription. Reach out to support and we will
				sort out any double billing.
			</div>
		{/if}

		<!-- Management, routed by where the subscription lives -->
		{#if webManaged}
			<div class="space-y-3 rounded-xl border p-4">
				<div>
					<p class="font-medium">Manage your subscription</p>
					<p class="text-sm text-muted-foreground">
						Update your card or cancel anytime. Cancelling keeps Pendi AI until the end of your
						current period.
					</p>
				</div>
				<div class="flex flex-wrap gap-2">
					{#if !isStoreClient()}
						<!-- The Dodo portal is an EXTERNAL billing URL — never rendered
						     inside a store client (Apple 3.1.1 / Play parity); the emailed
						     link below is the compliant path there. -->
						<Button variant="outline" size="sm" onclick={portal} disabled={opening}>
							<CreditCard class="size-4" />
							{opening ? 'Opening…' : 'Open billing portal'}
						</Button>
					{/if}
					<Button variant="ghost" size="sm" onclick={emailLink} disabled={emailing}>
						<Mail class="size-4" />
						{emailing ? 'Sending…' : 'Email me a management link'}
					</Button>
				</div>
			</div>
		{:else if storeManageable}
			<div class="space-y-3 rounded-xl border p-4">
				<div>
					<p class="font-medium">Manage your subscription</p>
					<p class="text-sm text-muted-foreground">
						Your subscription is billed through {subscription.manageOn === 'ios'
							? 'the App Store'
							: 'Google Play'}. Manage or cancel it there — cancelling keeps Pendi AI until the end
						of your current period.
					</p>
				</div>
				<Button variant="outline" size="sm" onclick={manageInStore} disabled={managing}>
					<CreditCard class="size-4" />
					{managing
						? 'Opening…'
						: subscription.manageOn === 'ios'
							? 'Manage in the App Store'
							: 'Manage in Google Play'}
				</Button>
			</div>
		{:else if storeManaged}
			<div class="rounded-xl border p-4">
				<p class="font-medium">Manage your subscription</p>
				<p class="mt-1 text-sm text-muted-foreground">{storeText}</p>
				{#if storeAccountUrl}
					<Button
						class="mt-3"
						variant="outline"
						size="sm"
						href={storeAccountUrl}
						target="_blank"
						rel="noreferrer"
					>
						<CreditCard class="size-4" />
						{subscription.manageOn === 'ios' ? 'Manage in the App Store' : 'Manage in Google Play'}
					</Button>
				{/if}
			</div>
		{:else if subscription.tier !== 'comp'}
			<div class="rounded-xl border p-4">
				<p class="font-medium">Manage your subscription</p>
				<p class="mt-1 text-sm text-muted-foreground">
					We will email you a secure link to manage or cancel your subscription.
				</p>
				<Button class="mt-3" variant="outline" size="sm" onclick={emailLink} disabled={emailing}>
					<Mail class="size-4" />
					{emailing ? 'Sending…' : 'Email me a management link'}
				</Button>
			</div>
		{/if}
	</div>
{/if}
