<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { DateFormatter, getLocalTimeZone, today } from '@internationalized/date';
	import type { PublicBillingConfig } from '@pendi/types';
	import {
		Sparkles,
		KeyRound,
		Unlock,
		Bell,
		Star,
		CalendarClock,
		HeartPulse
	} from '@lucide/svelte';
	import { Button } from '@pendi/ui/button';
	import Loader from '@pendi/ui/loader';
	import Notice from '@pendi/ui/notice';
	import { Input } from '@pendi/ui/input';
	import * as Collapsible from '@pendi/ui/collapsible';
	import TrialTimeline from '@pendi/ui/trial-timeline';
	import PlanGlimpse from './billing/plan-glimpse.svelte';
	import { api } from '$lib/api.js';
	import { auth } from '$lib/auth.svelte.js';
	import { runtime } from '$lib/runtime.js';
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
	import type { ManageClientKind } from '$lib/manage-routing.js';
	import SubscriptionBlock from './billing/subscription-block.svelte';
	import SubscriptionLegal from './billing/subscription-legal.svelte';

	// The Pendi AI trial screen, reached from onboarding's post-setup slot and from
	// the chat-fill banner's tap.
	//
	// TWO checkout paths, split by capability (#97): a mobile client with an IAP
	// bridge purchases through ITS STORE (Apple 3.1.1 / Play parity), everything
	// else through Dodo hosted checkout. A store client NEVER falls back to Dodo,
	// even when the store is unreachable — that would be a guideline violation, so
	// it retries instead.
	let {
		onDone,
		onBeforeCheckout
	}: {
		/** NOT called when the trial starts: that navigates out to hosted checkout. */
		onDone: () => void;
		/** Fires right before the checkout redirect, so the host can persist state
		 *  that has to survive a full-page navigation. */
		onBeforeCheckout?: () => void;
	} = $props();

	// At most ONCE: the loading-branch escape can race the un-cancelled onMount
	// self-skip, and a double fire runs the host's finalize twice.
	let doneFired = false;
	function fireDone() {
		if (doneFired) return;
		doneFired = true;
		onDone();
	}

	let config = $state<PublicBillingConfig | null>(null);
	let starting = $state(false);
	// Checkout running OUTSIDE this screen, in the system browser, so this one must
	// not sit offering a trial the user is mid-purchase on.
	let awaitingExternal = $state(false);

	// Gated to the external wait, so the mount-time self-skip stays silent.
	$effect(() => {
		if (!awaitingExternal || !subscription.aiEntitled) return;
		// An in-place redeem, or trial()'s own pre-flight, owns its feedback.
		if (redeeming || doneFired) return;
		toast.success('Pendi AI is on.');
		subscription.celebrateOnEntitlement();
		fireDone();
	});
	$effect(() => {
		if (!awaitingExternal) return;
		const t = setInterval(() => void subscription.hydrate(), 4000);
		return () => clearInterval(t);
	});
	let codeOpen = $state(false);
	let code = $state('');
	let redeeming = $state(false);
	let skipping = $state(false);
	let restoring = $state(false);

	// On the store path the STORE, not our config, owns price and eligibility.
	const storeClient = isStoreClient();
	let offer = $state<StoreOffer | null>(null);
	let offerFailed = $state(false);
	// The store cannot sell here at all: a steady state, not a transient failure —
	// no retry and no web-checkout fallback.
	let storeUnavailable = $state(false);
	let devicePlatform = $state<'ios' | 'android' | undefined>(undefined);
	const clientKind = $derived<ManageClientKind | undefined>(storeClient ? devicePlatform : 'web');

	// Single-biller exclusivity: an unentitled user whose subscription is STILL
	// owned by a billing method (a withheld repeat-identity trial keeps billing, a
	// scheduled cancel keeps its period) buys nothing new here.
	const blocked = $derived(!subscription.aiEntitled && subscription.hasActivePaidSource);

	const df = new DateFormatter('en', { month: 'long', day: 'numeric', year: 'numeric' });

	const price = $derived(
		storeClient
			? (offer?.product.displayPrice ?? '')
			: config
				? formatBillingPrice(config.price)
				: ''
	);
	const interval = $derived(config ? billingIntervalShort(config.price) : 'mo');
	// Web path only: a store's localized display price cannot be decomposed.
	const perDay = $derived(!storeClient && config ? formatPerDayPrice(config.price) : '');
	const billedEvery = $derived(
		config?.price.interval === 'year' ? 'billed yearly' : 'billed monthly'
	);
	const fullTrialDays = $derived(config?.trialDays ?? 7);

	// One trial per identity, EVER, server-enforced. On the STORE path the store's
	// intro-offer rule must ALSO pass: Apple/Google would run their own free period
	// while a spent identity gets no free access from us, so the copy must never
	// promise one. Asserted only once the verdict is KNOWN, or a loading offer
	// flashes "your trial's been used" at a genuine first-timer.
	const eligible = $derived(subscription.trialEligible);
	const exhausted = $derived(
		storeClient ? !!offer && !(offer.introEligible && eligible) : subscription.loaded && !eligible
	);
	const offerPending = $derived(storeClient && !offer && !storeUnavailable && !blocked);
	// A returning identity resumes the ORIGINAL end, and every date below derives
	// from it rather than from a fresh 7.
	const windowEndsAt = $derived.by(() => {
		if (exhausted) return undefined;
		const iso = subscription.trialEndsAt;
		if (!iso || Number.isNaN(Date.parse(iso))) return undefined;
		return iso;
	});
	const resuming = $derived(!!windowEndsAt);
	const trialDays = $derived.by(() => {
		if (!windowEndsAt) return fullTrialDays;
		const left = Math.round((Date.parse(windowEndsAt) - Date.now()) / 86_400_000);
		return Math.min(fullTrialDays, Math.max(1, left));
	});
	const reminderInDays = $derived(Math.max(1, trialDays - 3));
	const chargeDate = $derived.by(() => {
		if (!config) return '';
		// A resumed window charges at the ORIGINAL end, not today + trialDays.
		if (windowEndsAt) return df.format(new Date(Date.parse(windowEndsAt)));
		const d = today(getLocalTimeZone()).add({ days: trialDays });
		return df.format(d.toDate(getLocalTimeZone()));
	});

	const benefits = [
		{
			icon: CalendarClock,
			label: 'Plans your day',
			sub: 'A day shaped around your energy and rhythms.'
		},
		{
			icon: Sparkles,
			label: 'Fills your forms',
			sub: 'Tell Pendi about your life in chat, it sets up the rest.'
		},
		{
			icon: HeartPulse,
			label: 'Keeps you balanced',
			sub: 'Your goals, days, and wellbeing in one calm place.'
		}
	];

	const storeName = $derived(offer?.platform === 'android' ? 'Google Play' : 'the App Store');

	// The required charge disclosure. On the store path billing runs through the
	// store — no card on file with us — and the store owns the reminder cadence.
	const milestones = $derived([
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
				? `You're billed ${price}/${interval} through ${storeName} unless you cancel first.`
				: `Your card is charged ${price}/${interval} unless you cancel first.`
		}
	]);

	onMount(async () => {
		try {
			// Together, so this never offers a trial to someone who already has AI: a
			// fresh onboarding has not hydrated the subscription yet.
			const [cfg] = await Promise.all([
				api.getPublicBillingConfig(),
				subscription.hydrate().catch(() => undefined)
			]);
			config = cfg;
			// Nothing to sell, so continue past the step: per #97 §C an entitled user
			// is never shown a paywall or a second purchase.
			if (!config.enabled || subscription.aiEntitled) {
				fireDone();
				return;
			}
			if (storeClient) {
				if ((await storeAvailability()) === 'ready') {
					devicePlatform = await storeDevicePlatform();
					await loadOffer();
				} else {
					storeUnavailable = true;
				}
			}
		} catch {
			// Pricing we cannot resolve must not trap onboarding.
			fireDone();
		}
	});

	async function loadOffer() {
		offerFailed = false;
		try {
			offer = config ? await loadStoreOffer(config) : null;
			offerFailed = !offer;
		} catch {
			offerFailed = true;
		}
	}

	async function trial() {
		starting = true;
		try {
			// The entitlement may have landed somewhere this screen doesn't watch, and a
			// payment surface must never open for someone already subscribed.
			await subscription.hydrate();
			if (subscription.aiEntitled) {
				if (!doneFired) {
					toast.success("It looks like you're already subscribed. Pendi AI is on.");
					subscription.celebrateOnEntitlement();
				}
				fireDone();
				return;
			}
			if (storeClient) {
				if (!offer) return;
				const res = await purchaseFromStore(offer);
				if (res.outcome === 'purchased') {
					// Celebrate only when the SERVER agrees. The wizard moves on either way:
					// onboarding is never trapped behind billing.
					if (res.conflict === 'account-mismatch')
						toast.error(
							'This purchase is linked to a different Pendi account. Sign in with that account to use it.'
						);
					else if (res.entitled) {
						toast.success('You’re all set. Pendi AI is on.');
						subscription.celebrateOnEntitlement();
					} else if (res.synced && !subscription.trialEligible && subscription.hasActivePaidSource)
						// The WITHHELD-TRIAL state, not sync lag: the store ran its own free
						// period but this identity's one trial is spent, so AI stays off for
						// the whole of it. Never promise "in a moment" for a week-long wait,
						// and never celebrate.
						toast.info(
							`Subscription confirmed. Your one free trial was already used, so Pendi AI turns on when the store's free period ends and billing starts. Cancel before then in your ${storeName} subscriptions if you don't want that.`
						);
					else {
						// The grant trails the charge, so arm the celebration for the re-hydrate.
						subscription.celebrateOnEntitlement();
						toast.info("Payment received – we're finishing setup. Pendi AI unlocks in a moment.");
					}
					fireDone();
				} else if (res.outcome === 'pending') {
					// Ask to Buy: the approval lands later, via the purchase-updated listener.
					toast.info('Waiting for approval. Pendi AI unlocks as soon as it lands.');
					fireDone();
				} else if (res.outcome === 'already-subscribed') {
					// The store's manage sheet is the one compliant affordance here.
					toast.info(`You already have a subscription through ${storeName}.`);
					await manageStoreSubscriptions();
				}
				// 'cancelled' — the user closed the sheet; stay right here.
				return;
			}
			onBeforeCheckout?.();
			// The `onboarding` origin makes the return screen re-enter the wizard.
			await startCheckout('pendi', 'onboarding');
			// On native the SYSTEM browser opened and we are still on screen, so the CTA
			// must not stay live to mint a second checkout. On web, nothing runs past
			// here.
			if (runtime.openExternal()) awaitingExternal = true;
		} catch (e) {
			if (e instanceof StorePurchaseBlockedError) {
				// purchaseFromStore hydrated before throwing, so `blocked` has already
				// re-rendered this step and the toast only explains the click.
				toast.info("You already have a subscription. Manage it where it's billed.");
				return;
			}
			toast.error((e as Error).message || "Couldn't start the trial just now.");
		} finally {
			starting = false;
		}
	}

	/** The mandatory store affordance: reattach, never a fresh charge. */
	async function restore() {
		restoring = true;
		try {
			const res = await restoreFromStore(offer?.platform);
			if (res.entitled) {
				toast.success('Subscription restored. Pendi AI is on.');
				subscription.celebrateOnEntitlement();
				fireDone();
			} else if (res.found) {
				// A purchase the server couldn't confirm is not "nothing to restore".
				subscription.celebrateOnEntitlement();
				toast.info(
					"We found your subscription but couldn't confirm it just now. Give it a moment, then tap Restore again."
				);
				fireDone();
			} else {
				toast.message('No purchases to restore on this store account.');
			}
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
			fireDone();
		} catch {
			toast.error("That code didn't work. Check it and try again.");
		} finally {
			redeeming = false;
		}
	}

	function later() {
		skipping = true;
		fireDone();
	}
</script>

<!-- Only paint the paywall once we KNOW it is enabled: a null config is loading, a
     disabled one is about to self-skip, and neither may flash an upsell. -->
{#if config?.enabled}
	<div class="space-y-8">
		<header class="space-y-3">
			<PlanGlimpse />
			{#if resuming && !offerPending}
				<p class="text-sm font-medium text-primary">Welcome back</p>
			{/if}
			<h1 class="font-display text-3xl font-semibold tracking-tight">
				{#if blocked}
					You already have a subscription
				{:else if storeUnavailable}
					Pendi AI is coming here soon
				{:else if offerPending}
					Pendi AI
				{:else if exhausted}
					Turn Pendi AI back on
				{:else if resuming}
					{trialDays} {trialDays === 1 ? 'day' : 'days'} of free trial left
				{:else}
					Try Pendi AI free for {trialDays} days
				{/if}
			</h1>
			<p class="text-muted-foreground">
				{#if blocked}
					There's nothing new to buy – Pendi AI reconnects through your existing subscription.
					Manage it where it's billed, and the rest of Pendi works in the meantime.
				{:else if storeUnavailable}
					Subscriptions aren't available in this version of the app yet. Keep going on Free –
					everything else in Pendi works, and this step will light up when they arrive.
				{:else if offerPending}
					Pendi AI shapes your days around you, and the rest of Pendi works either way.
				{:else if exhausted}
					{storeClient
						? "A free trial isn't available here: it's one per person, and it's been used. Turn Pendi AI back on to keep it shaping your days, and the rest of Pendi works either way."
						: "You've already used your free trial. Turn Pendi AI back on to keep it shaping your days, and the rest of Pendi works either way."}
				{:else if resuming}
					Your free trial is still open – it runs until {chargeDate}. Pendi AI shapes your days
					around you, and the rest of Pendi works either way.
				{:else}
					Invest in your days up front. Pendi AI shapes them around you, and the rest of Pendi works
					either way.
				{/if}
			</p>
		</header>

		<ul class="space-y-3.5">
			{#each benefits as b (b.label)}
				{@const Icon = b.icon}
				<li class="flex items-start gap-3">
					<span
						class="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"
					>
						<Icon class="size-4.5" />
					</span>
					<div class="pt-0.5">
						<p class="text-sm font-medium leading-tight">{b.label}</p>
						<p class="mt-0.5 text-sm text-muted-foreground">{b.sub}</p>
					</div>
				</li>
			{/each}
		</ul>

		<!-- The charge disclosure, in the shape the state allows: an exhausted user gets
		     a plain subscribe line, and a dead store has nothing to disclose. -->
		{#if blocked && clientKind}
			<SubscriptionBlock client={clientKind} />
		{:else if offerPending}
			<!-- A neutral placeholder while the store answers, never the exhausted claim
			     or an empty "/mo" price. A failed load leaves the retry card alone. -->
			{#if !offerFailed}
				<div
					class="flex min-h-24 items-center justify-center rounded-xl border p-4 sm:p-5"
					aria-live="polite"
				>
					<Loader size="md" />
				</div>
			{/if}
		{:else if !storeUnavailable}
			<div class="rounded-xl border p-4 sm:p-5">
				{#if exhausted}
					<p class="text-sm font-medium">{price}/{interval}</p>
					<p class="mt-2 text-sm text-muted-foreground">
						{#if storeClient}
							A free trial isn't available here (it's one per person, and it's been used). Turn
							Pendi AI on and you're billed {price}/{interval} through {storeName}.
						{:else}
							No free trial this time, it's already been used. Turn Pendi AI back on and your card
							is charged {price}/{interval}.
						{/if}
					</p>
				{:else}
					<p class="text-sm font-medium">
						{#if resuming}
							{trialDays}
							{trialDays === 1 ? 'day' : 'days'} of trial left, then {price}/{interval}{perDay
								? ` (about ${perDay} a day)`
								: ''}
						{:else}
							{trialDays}-day free trial, then {price}/{interval}{perDay
								? ` (about ${perDay} a day, ${billedEvery})`
								: ''}
						{/if}
					</p>
					<div class="mt-4">
						<TrialTimeline steps={milestones} />
					</div>
				{/if}
				{#if auth.user?.email}
					<!-- OAuth signups may not know which email their provider handed us. -->
					<p class="mt-1 border-t pt-3 text-xs text-muted-foreground">
						Receipts and reminders go to
						<span class="font-medium text-foreground">{auth.user.email}</span>.
					</p>
				{/if}
			</div>
		{/if}

		<div class="space-y-2.5">
			{#if blocked}
				<!-- Deliberately no buy CTA: the block card above carries the one manage
				     affordance, and skip keeps working. -->
			{:else if storeUnavailable}
				<!-- Nothing transient to retry, and a store client never falls back to web
				     checkout (anti-steering). Skip remains. -->
				<div class="rounded-xl border p-4 text-center">
					<p class="text-sm text-muted-foreground">
						Subscriptions aren't available in this version of the app yet.
					</p>
				</div>
			{:else}
				<SubscriptionLegal
					platform={storeClient ? (offer?.platform ?? devicePlatform) : undefined}
				/>
				{#if storeClient && offerFailed}
					<!-- A retry, never a web-checkout fallback (anti-steering). -->
					<Notice variant="warning">
						<p>We couldn't reach {storeName} just now.</p>
						<Button variant="outline" size="sm" onclick={loadOffer}>Try again</Button>
					</Notice>
				{/if}
				{#if awaitingExternal}
					<div role="status" class="space-y-2 rounded-lg border p-4 text-center">
						<div class="flex items-center justify-center gap-2.5">
							<Loader size="sm" />
							<p class="text-sm font-medium">Finishing up in your browser</p>
						</div>
						<p class="text-xs text-muted-foreground">
							Complete the checkout there. This screen continues on its own the moment it's done.
						</p>
						<button
							type="button"
							class="mx-auto block text-xs text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline disabled:opacity-50"
							onclick={trial}
							disabled={starting}
						>
							{starting ? 'Opening checkout…' : 'Reopen checkout'}
						</button>
					</div>
				{:else}
					<Button
						class="w-full"
						onclick={trial}
						disabled={starting || !config || (storeClient && !offer)}
					>
						{#if starting}
							{storeClient ? 'Waiting for the store…' : 'Opening checkout…'}
						{:else if offerPending}
							Checking the store…
						{:else if exhausted}
							Turn Pendi AI on · {price}/{interval}
						{:else if resuming}
							Resume my free trial
						{:else}
							Start my {trialDays}-day free trial
						{/if}
					</Button>
					{#if !offerPending}
						<p class="text-center text-xs text-muted-foreground">
							{#if exhausted}
								{storeClient
									? `Cancel anytime in your subscriptions on ${storeName}.`
									: 'Cancel anytime in Settings.'}
							{:else}
								No charge today. Cancel anytime.
							{/if}
						</p>
					{/if}
				{/if}
				{#if storeClient}
					<button
						type="button"
						class="mx-auto block text-xs text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline disabled:opacity-50"
						onclick={restore}
						disabled={restoring}
					>
						{restoring ? 'Restoring…' : 'Restore Purchases'}
					</button>
				{/if}
			{/if}

			<!-- App Store 3.1.1 / Play payments: a store client unlocks only through its store. -->
			{#if !storeClient}
				<Collapsible.Root bind:open={codeOpen} class="pt-1">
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
							<Button
								type="submit"
								variant="secondary"
								size="sm"
								disabled={!code.trim() || redeeming}
							>
								{redeeming ? 'Checking…' : 'Redeem'}
							</Button>
						</form>
					</Collapsible.Content>
				</Collapsible.Root>
			{/if}
		</div>

		<div class="flex justify-center border-t pt-5">
			<Button type="button" variant="ghost" onclick={later} disabled={skipping}>
				Maybe later, continue on Free
			</Button>
		</div>
	</div>
{:else}
	<!-- The escape must exist HERE too: a slow config fetch would otherwise trap the
	     user with no back and no skip. -->
	<div class="flex min-h-40 flex-col items-center justify-center gap-6" aria-live="polite">
		<Loader size="md" />
		<Button type="button" variant="ghost" onclick={later} disabled={skipping}>
			Maybe later, continue on Free
		</Button>
	</div>
{/if}
