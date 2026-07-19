<script lang="ts">
	import { onMount } from 'svelte';
	import { DateFormatter, getLocalTimeZone, today } from '@internationalized/date';
	import { toast } from 'svelte-sonner';
	import type { PublicBillingConfig } from '@pendi/types';
	import { Bell, KeyRound, Star, Unlock } from '@lucide/svelte';
	import { Button } from '@pendi/ui/button';
	import { Input } from '@pendi/ui/input';
	import * as Collapsible from '@pendi/ui/collapsible';
	import TrialTimeline from '@pendi/ui/trial-timeline';
	import PlanGlimpse from './plan-glimpse.svelte';
	import { api } from '$lib/api.js';
	import {
		subscription,
		startCheckout,
		formatBillingPrice,
		formatPerDayPrice,
		billingIntervalShort
	} from '$lib/subscription.svelte.js';
	import {
		isIapAccountMismatch,
		isStoreClient,
		loadStoreOffer,
		manageStoreSubscriptions,
		purchaseFromStore,
		restoreFromStore,
		storeAvailability,
		storeDevicePlatform,
		StorePurchaseBlockedError,
		type StoreOffer
	} from '$lib/store-purchase.js';
	import { storeDisplayName, type ManageClientKind } from '$lib/manage-routing.js';
	import SubscriptionBlock from './subscription-block.svelte';

	// A warm upsell for the hosted-AI paywall — never a raw "unavailable". Shown
	// where an AI surface needs a subscription the user doesn't have. Offers the
	// free trial and an access-code path (reviewer/tester). AI is a feature,
	// never a gate: the deterministic app already works — this only turns the AI
	// accelerator on.
	//
	// Checkout splits by capability (#97): a mobile client with an IAP bridge
	// buys through ITS STORE (payment sheet, store price, Restore Purchases);
	// everyone else opens Dodo hosted checkout. A store client never falls back
	// to a web checkout (anti-steering).
	let {
		onRedeemed,
		title = 'Turn on Pendi AI',
		blurb = 'Chat that plans your day, fills your forms, and keeps your life in one place. The rest of Pendi keeps working either way.'
	}: {
		onRedeemed?: () => void;
		title?: string;
		blurb?: string;
	} = $props();

	let config = $state<PublicBillingConfig | null>(null);
	let starting = $state(false);
	let codeOpen = $state(false);
	let code = $state('');
	let redeeming = $state(false);
	let restoring = $state(false);

	// Store path (mobile IAP bridge): the store's localized price + its own
	// intro-offer eligibility drive the copy, and the CTA runs the payment sheet.
	const storeClient = isStoreClient();
	let offer = $state<StoreOffer | null>(null);
	let offerFailed = $state(false);
	// A store client whose store can't sell here at all (e.g. Android before
	// Play Billing ships) — an honest steady state: no purchase CTA, no retry
	// lie, and NEVER a web-checkout fallback (anti-steering). The access-code
	// path stays for reviewers/testers.
	let storeUnavailable = $state(false);
	// Which store THIS device buys through (probed on mount when storeClient) —
	// the client half of the manage-affordance matrix for the block state.
	let devicePlatform = $state<'ios' | 'android' | undefined>(undefined);
	const clientKind = $derived<ManageClientKind | undefined>(storeClient ? devicePlatform : 'web');

	// Single-biller exclusivity: while ANY paid method still owns the sub (even
	// one granting no access — a withheld repeat-identity trial still bills),
	// render the block state with its ONE compliant manage affordance instead
	// of a buy CTA. Purely reactive: the CTA returns once a refreshed DTO shows
	// the old method fully ended.
	const blocked = $derived(!subscription.aiEntitled && subscription.hasActivePaidSource);

	// One trial per identity, EVER: `trialEligible` is the server's verdict
	// (never trialed, or still inside the single 7-day window the first
	// activation opened). On the store path the STORE's intro-offer rule must
	// ALSO pass — Apple/Google would happily run their own "free" period, but a
	// spent identity gets no free access from us during it, so promising a
	// trial there would be a lie. The verdict lands BEFORE any payment sheet.
	const eligible = $derived(subscription.trialEligible);
	const canTrial = $derived(storeClient ? (offer?.introEligible ?? false) && eligible : eligible);
	// A returning identity still inside its window resumes the ORIGINAL end —
	// copy says "runs until {date}", never a fresh 7 days.
	const windowEndsAt = $derived.by(() => {
		if (!canTrial) return undefined;
		const iso = subscription.trialEndsAt;
		if (!iso || Number.isNaN(Date.parse(iso))) return undefined;
		return iso;
	});
	// The honest "no trial" explainer, only once we truly KNOW it (post-hydrate
	// for the identity rule, post-offer for the store rule) — never a loading
	// flash claiming a first-timer's trial was used.
	const trialSpent = $derived(
		(subscription.loaded && !eligible) || (storeClient && !!offer && !offer.introEligible)
	);
	const storeName = $derived(storeDisplayName(offer?.platform ?? devicePlatform ?? 'ios'));
	// Store client, verdict unknown (offer not loaded, store not ruled out):
	// render a neutral checking state - never the paid CTA for a possibly
	// trial-eligible first-timer (onboarding's offerPending guard, adopted).
	const offerPending = $derived(storeClient && !offer && !storeUnavailable && !blocked);
	const price = $derived.by(() => {
		if (!config?.enabled) return '';
		return (storeClient ? offer?.product.displayPrice : formatBillingPrice(config.price)) ?? '';
	});
	const per = $derived(config ? billingIntervalShort(config.price) : 'mo');
	// The honest low anchor beside the exact recurring price (web path only:
	// a store's localized display price can't be decomposed).
	const perDay = $derived(!storeClient && config?.enabled ? formatPerDayPrice(config.price) : '');
	// First-person, outcome-first labels: the trial CTA states the user's own
	// intent; the paid CTA names the gain and the exact price, never
	// "Subscribe" (the two words a hesitant user fears are the charge and the
	// signing up).
	const ctaLabel = $derived.by(() => {
		if (offerPending) return offerFailed ? 'Try the store again' : 'Checking the store…';
		if (canTrial)
			return windowEndsAt
				? 'Resume my free trial'
				: `Start my ${config?.trialDays ?? 7}-day free trial`;
		return price ? `Turn Pendi AI on · ${price}/${per}` : 'Turn Pendi AI on';
	});
	const priceLine = $derived.by(() => {
		if (!config?.enabled || !price) return '';
		if (!canTrial) return `${price}/${per}${perDay ? ` (about ${perDay} a day)` : ''}.`;
		return windowEndsAt
			? `Your free trial runs until ${fmtDate(windowEndsAt)}, then ${price}/${per}${
					perDay ? ` (about ${perDay} a day)` : ''
				}.`
			: `${config.trialDays}-day free trial, then ${price}/${per}${
					perDay ? ` (about ${perDay} a day)` : ''
				}.`;
	});
	// The safety-net timeline, HERE where users actually convert (chat +
	// Settings), not only in onboarding: what unlocks now, the reminder before
	// any charge, and exactly when and what is charged. Mirrors
	// onboarding-payment's derivations; resume keeps the ORIGINAL end date.
	const trialDays = $derived.by(() => {
		const full = config?.trialDays ?? 7;
		if (!windowEndsAt) return full;
		const left = Math.round((Date.parse(windowEndsAt) - Date.now()) / 86_400_000);
		return Math.min(full, Math.max(1, left));
	});
	const reminderInDays = $derived(Math.max(1, trialDays - 3));
	// Calendar math, never raw ms (a DST boundary would state the wrong charge
	// day on a legal disclosure) - the same derivation and format onboarding's
	// timeline uses, so the two surfaces can never disagree.
	const chargeDate = $derived.by(() => {
		if (windowEndsAt) return df.format(new Date(Date.parse(windowEndsAt)));
		const d = today(getLocalTimeZone()).add({ days: trialDays });
		return df.format(d.toDate(getLocalTimeZone()));
	});
	const timelineSteps = $derived([
		{
			icon: Unlock,
			title: 'Today',
			description: 'Pendi AI unlocks in full, free. Nothing is charged now.'
		},
		{
			icon: Bell,
			title: `In ${reminderInDays} ${reminderInDays === 1 ? 'day' : 'days'}`,
			description: storeClient
				? `You'll get a reminder from ${storeName} before the trial ends.`
				: "We'll remind you the trial is ending, then daily until the last day."
		},
		{
			icon: Star,
			title: `On ${chargeDate}`,
			description: storeClient
				? `You're billed ${price}/${per} through ${storeName} unless you cancel first.`
				: `Your card is charged ${price}/${per} unless you cancel first.`
		}
	]);

	const df = new DateFormatter('en', { month: 'long', day: 'numeric', year: 'numeric' });
	function fmtDate(iso: string): string {
		return new Intl.DateTimeFormat(undefined, {
			month: 'long',
			day: 'numeric'
		}).format(Date.parse(iso));
	}

	onMount(async () => {
		// Fresh entitlement first (coalesced with any in-flight hydrate): the
		// block state must reflect the server's CURRENT view, not the last render.
		void subscription.hydrate();
		try {
			config = await api.getPublicBillingConfig();
			if (storeClient && config) {
				if ((await storeAvailability()) === 'ready') {
					devicePlatform = await storeDevicePlatform();
					try {
						offer = await loadStoreOffer(config);
					} catch {
						offerFailed = true;
					}
					if (!offer) offerFailed = true;
				} else {
					storeUnavailable = true;
				}
			}
		} catch {
			// The price line just stays hidden; the trial button still works.
		}
	});

	async function trial() {
		starting = true;
		try {
			if (storeClient) {
				// Store payment sheet, in place. When the offer didn't load (store
				// unreachable) retry the load — never fall back to web checkout.
				if (!offer) {
					offer = config ? await loadStoreOffer(config) : null;
					if (!offer) {
						toast.error("Couldn't reach the store just now. Try again in a moment.");
						return;
					}
				}
				const res = await purchaseFromStore(offer);
				if (res.outcome === 'purchased') {
					// Only celebrate when the SERVER agrees the user is entitled —
					// a charge the entitlement hasn't caught up with yet gets the
					// honest "finishing setup" (the receipt retries in the background).
					if (res.conflict === 'account-mismatch')
						toast.error(
							'This purchase is linked to a different Pendi account. Sign in with that account to use it.'
						);
					else if (res.entitled) {
						toast.success('You’re all set. Pendi AI is on.');
						subscription.celebrateOnEntitlement();
					} else if (res.synced && !subscription.trialEligible && subscription.hasActivePaidSource)
						// The WITHHELD-TRIAL state, not sync lag: the store ran its own
						// free period, but this identity's one trial is spent, so the
						// server deterministically withholds AI until the store's free
						// period ends and billing starts. "Unlocks in a moment" would be
						// false for the whole week — say what actually happens. No
						// celebration: AI stays off for the whole free period.
						toast.info(
							`Subscription confirmed. Your one free trial was already used, so Pendi AI turns on when the store's free period ends and billing starts. Cancel before then in your ${storeName} subscriptions if you don't want that.`
						);
					else {
						// Paid but the grant hasn't landed yet — arm the celebration so
						// it fires the instant the server-side subscription.changed
						// re-hydrates entitlement.
						subscription.celebrateOnEntitlement();
						toast.info("Payment received – we're finishing setup. Pendi AI unlocks in a moment.");
					}
				} else if (res.outcome === 'pending')
					toast.info('Waiting for approval. Pendi AI unlocks as soon as it lands.');
				else if (res.outcome === 'already-subscribed') {
					// Same store, still owning the sub — route to its manage sheet
					// (the one compliant affordance), never a second charge.
					toast.info(`You already have a subscription through ${storeName}.`);
					await manageStoreSubscriptions();
				}
				return;
			}
			await startCheckout('pendi');
			// startCheckout navigates away on success; if it returns, nothing opened.
		} catch (e) {
			if (e instanceof StorePurchaseBlockedError) {
				// A DIFFERENT method owns the sub: purchaseFromStore hydrated before
				// throwing, so `blocked` above re-renders this surface into the block
				// state with the right affordance — the toast just explains the click.
				toast.info("You already have a subscription. Manage it where it's billed.");
				return;
			}
			toast.error((e as Error).message || "Couldn't start the trial just now.");
		} finally {
			starting = false;
		}
	}

	/** Mandatory store affordance: reattach an existing store sub — never a charge. */
	async function restore() {
		restoring = true;
		try {
			const res = await restoreFromStore(offer?.platform);
			if (res.entitled) {
				toast.success('Subscription restored. Pendi AI is on.');
				subscription.celebrateOnEntitlement();
			} else if (res.found) {
				// The store DOES have a purchase, the server just hasn't confirmed it
				// yet (a transient validation issue) — say so honestly and arm the
				// celebration for when it lands, never the misleading "nothing here".
				subscription.celebrateOnEntitlement();
				toast.info(
					"We found your subscription but couldn't confirm it just now. Give it a moment, then tap Restore again."
				);
			} else toast.message('No purchases to restore on this store account.');
		} catch (e) {
			if (isIapAccountMismatch(e))
				toast.error(
					'That subscription is linked to a different Pendi account. Sign in with that account to use it.'
				);
			else toast.error("Couldn't reach the store to restore just now.");
		} finally {
			restoring = false;
		}
	}

	async function redeem() {
		const c = code.trim();
		if (!c || redeeming) return;
		redeeming = true;
		try {
			await api.redeemCode(c);
			await subscription.hydrate();
			toast.success('You’re all set. Pendi AI is on.');
			code = '';
			codeOpen = false;
			onRedeemed?.();
		} catch {
			toast.error("That code didn't work. Check it and try again.");
		} finally {
			redeeming = false;
		}
	}
</script>

<div class="flex flex-col items-center text-center">
	<!-- Visual proof over abstract art: a glimpse of an actual Pendi day. -->
	<PlanGlimpse />
	<h2 class="mt-3 font-display text-xl font-semibold tracking-tight">{title}</h2>
	<p class="mt-2 max-w-sm text-sm text-muted-foreground">{blurb}</p>

	{#if blocked && clientKind}
		<!-- Single-biller exclusivity: a billing method still owns the sub, so no
		     buy CTA — one compliant manage affordance instead (block matrix). -->
		<div class="mt-4 w-full max-w-sm">
			<SubscriptionBlock client={clientKind} />
		</div>
	{:else if storeUnavailable}
		<!-- The honest no-store state: nothing to buy here (yet), nothing to retry.
		     The deterministic app keeps working; the access code remains below. -->
		<p class="mt-4 max-w-sm text-sm text-muted-foreground">
			Subscriptions aren't available in this version of the app yet. Everything else in Pendi keeps
			working in the meantime.
		</p>
	{:else}
		{#if priceLine}
			<p class="mt-3 text-sm font-medium">{priceLine}</p>
		{/if}
		{#if trialSpent}
			<!-- The one-per-identity verdict, stated BEFORE any payment sheet: a
			     store "free" period would grant no Pendi AI access to a spent
			     identity, so nothing here promises free. -->
			<p class="mt-2 max-w-sm text-xs text-muted-foreground">
				No free trial this time: it's one per person, and it's been used.
			</p>
		{/if}
		{#if canTrial && config?.enabled && price}
			<!-- The reassurance belongs at the moment of intent: the same 3-step
			     disclosure onboarding shows, for the surface people convert from. -->
			<div class="mt-4 w-full max-w-sm">
				<TrialTimeline heading="How your free trial works" steps={timelineSteps} />
			</div>
		{/if}

		<Button class="mt-5" onclick={trial} disabled={starting}>
			{starting ? (storeClient ? 'Waiting for the store…' : 'Opening…') : ctaLabel}
		</Button>
		<!-- The uncertainty-killer sits UNDER the button, where the hesitation
		     happens; the price line above stops asserting "cancel anytime" so
		     nothing is said twice. -->
		{#if !offerPending}
			<p class="mt-2 max-w-sm text-xs text-muted-foreground">
				{#if canTrial}
					{storeClient
						? 'No charge today. Cancel anytime.'
						: "No charge today. Cancel anytime, and we'll remind you before the trial ends."}
				{:else}
					{storeClient
						? `Cancel anytime in your subscriptions on ${storeName}.`
						: 'Cancel anytime in Settings.'}
				{/if}
			</p>
		{/if}

		{#if storeClient}
			<button
				type="button"
				class="mt-3 text-xs text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline disabled:opacity-50"
				onclick={restore}
				disabled={restoring}
			>
				{restoring ? 'Restoring…' : 'Restore Purchases'}
			</button>
		{/if}
	{/if}

	<Collapsible.Root bind:open={codeOpen} class="mt-4 w-full max-w-xs">
		<Collapsible.Trigger
			class="mx-auto flex items-center gap-1.5 text-xs text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline"
		>
			<KeyRound class="size-3" /> Have an access code?
		</Collapsible.Trigger>
		<Collapsible.Content class="pt-3">
			<form
				class="flex items-center gap-2"
				onsubmit={(e) => {
					e.preventDefault();
					void redeem();
				}}
			>
				<Input
					bind:value={code}
					placeholder="Access code"
					autocomplete="off"
					aria-label="Access code"
					class="h-9"
				/>
				<Button type="submit" variant="secondary" size="sm" disabled={!code.trim() || redeeming}>
					{redeeming ? 'Checking…' : 'Redeem'}
				</Button>
			</form>
		</Collapsible.Content>
	</Collapsible.Root>
</div>
