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
	import { Input } from '@pendi/ui/input';
	import * as Collapsible from '@pendi/ui/collapsible';
	import { api } from '$lib/api.js';
	import { auth } from '$lib/auth.svelte.js';
	import { runtime } from '$lib/runtime.js';
	import {
		subscription,
		startCheckout,
		formatBillingPrice,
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

	// The Pendi AI trial screen. Two roads in, both post-value: onboarding's ONE
	// post-setup slot — after every act and the account, right before the
	// finishing save; never before the work, never mid-wizard — and the
	// chat-fill banner's "Start the free trial" tap. Offers the trial with the
	// legally-required charge disclosure, plus an access-code bypass
	// (reviewers/testers) and a "Maybe later" that continues on Free. AI is a
	// feature, never a gate: skipping loses no core capability.
	//
	// TWO checkout paths, split by capability (#97): a mobile client with an IAP
	// bridge purchases through ITS STORE (StoreKit / Play payment sheet, store
	// price, no card form, no external checkout — Apple 3.1.1 / Play parity);
	// everything else goes to Dodo hosted checkout. A store client NEVER falls
	// back to Dodo, even when the store is unreachable — that would be a
	// guideline violation, so it retries instead.
	let {
		onDone,
		onBeforeCheckout
	}: {
		/** Continue past the trial screen — called on skip and on a successful code
		 *  redeem. (Starting the trial navigates out to hosted checkout instead.) */
		onDone: () => void;
		/** Called right before the checkout redirect, so the host can persist the
		 *  in-progress onboarding to survive the full-page navigation. */
		onBeforeCheckout?: () => void;
	} = $props();

	// `onDone` must fire at most ONCE: the loading-branch escape ("Maybe later")
	// can race the un-cancelled onMount self-skip continuation, and a double
	// fire would run the host's finalize twice (double save, spurious errors).
	let doneFired = false;
	function fireDone() {
		if (doneFired) return;
		doneFired = true;
		onDone();
	}

	let config = $state<PublicBillingConfig | null>(null);
	let starting = $state(false);
	// Checkout is running OUTSIDE this screen: the native shell opened Dodo in
	// the SYSTEM browser and the app never navigated. The screen must not sit
	// offering a trial the user is mid-purchase on — it waits, watches the
	// entitlement, and continues on its own the moment it lands.
	let awaitingExternal = $state(false);

	// Continue automatically when the entitlement arrives while waiting. The
	// stores are already wired to notice: the `subscription.changed` SSE, the
	// focus/visibility re-hydrate (returning from the browser focuses the app),
	// and the poll below for the window-never-refocused corner. Gated to the
	// external wait so the mount-time self-skip stays the one silent path.
	$effect(() => {
		if (!awaitingExternal || !subscription.aiEntitled) return;
		// An in-place redeem owns its own toast + finish — don't double up when
		// a code is entered while the browser checkout is still open.
		if (redeeming) return;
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

	// Store path (mobile IAP bridge). The offer carries the STORE's localized
	// price + intro-offer eligibility — on this path the store, not our config,
	// is the source of truth for what the user sees and is charged.
	const storeClient = isStoreClient();
	let offer = $state<StoreOffer | null>(null);
	let offerFailed = $state(false);
	// The store client's store can't sell here at all (e.g. Android before Play
	// Billing ships): an honest steady state, not a transient failure — no retry,
	// no web-checkout fallback, and the free path continues untrapped.
	let storeUnavailable = $state(false);
	// Which store THIS device buys through (probed on mount when storeClient) —
	// the client half of the manage-affordance matrix for the block state.
	let devicePlatform = $state<'ios' | 'android' | undefined>(undefined);
	const clientKind = $derived<ManageClientKind | undefined>(storeClient ? devicePlatform : 'web');

	// Single-biller exclusivity: an unentitled user whose subscription is STILL
	// owned by a billing method (a withheld repeat-identity trial keeps billing;
	// a scheduled cancel keeps its period) buys nothing new here — render the
	// block state with the one compliant manage affordance and let them continue
	// on Free. Entitled users never reach this step (onMount → onDone).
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
	const fullTrialDays = $derived(config?.trialDays ?? 7);

	// One trial per identity, EVER (server-enforced): `trialEligible` says
	// whether this identity may still start — or resume — its single 7-day
	// window. On the STORE path the store's intro-offer rule must ALSO pass:
	// Apple/Google would happily run their own "free" period, but a spent
	// identity gets no free access from us during it, so the copy must never
	// promise one. `exhausted` → a plain subscribe disclosure, decided BEFORE
	// any payment sheet ever opens — and only asserted once the verdict is
	// actually KNOWN (offer loaded on the store path, entitlement hydrated on
	// web), mirroring ai-upsell's trialSpent guard: a loading offer must never
	// flash "your trial's been used" at a genuine first-timer.
	const eligible = $derived(subscription.trialEligible);
	const exhausted = $derived(
		storeClient ? !!offer && !(offer.introEligible && eligible) : subscription.loaded && !eligible
	);
	// Store path, verdict still unknown (offer not loaded, store not ruled out):
	// render a neutral state — no "back on"/"been used" claim, no trial-day
	// promise, no empty "/mo" price — until the store answers (or fails, which
	// shows the retry card alone).
	const offerPending = $derived(storeClient && !offer && !storeUnavailable && !blocked);
	// A returning identity still inside its window resumes the ORIGINAL end —
	// every date/day below derives from it: "runs until {date}", never a fresh
	// 7 days.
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

	// What Pendi AI does — the "why" before the "how".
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

	// The trial timeline, doubling as the required charge disclosure: what unlocks
	// now, the reminder before any charge, and exactly when/what you're charged.
	// Store path: billing runs through the store (no card on file with us), and
	// the store owns the trial-ending reminder cadence.
	const milestones = $derived([
		{
			icon: Unlock,
			title: 'Today',
			sub: 'Pendi AI unlocks in full, free. Nothing is charged now.'
		},
		{
			icon: Bell,
			title: `In ${reminderInDays} ${reminderInDays === 1 ? 'day' : 'days'}`,
			sub: storeClient
				? `${storeName} reminds you before the trial ends.`
				: "We'll remind you the trial is ending, then daily until the last day."
		},
		{
			icon: Star,
			title: `On ${chargeDate}`,
			sub: storeClient
				? `You're billed ${price}/${interval} through ${storeName} unless you cancel first. Cancel anytime in your ${storeName} subscriptions.`
				: `Your card is charged ${price}/${interval} unless you cancel first. Cancel anytime in Settings.`
		}
	]);

	onMount(async () => {
		try {
			// Resolve pricing and the true entitlement together, so we never show
			// "start a trial" to someone who already has AI (a fresh onboarding hasn't
			// hydrated the subscription yet).
			const [cfg] = await Promise.all([
				api.getPublicBillingConfig(),
				subscription.hydrate().catch(() => undefined)
			]);
			config = cfg;
			// Nothing to sell → continue past the step: paywall disabled (self-hosted /
			// off), or the user is already entitled (subscribed on ANY platform, or
			// redeemed a code earlier) — per #97 §C an entitled user is never shown a
			// paywall or a second purchase.
			if (!config.enabled || subscription.aiEntitled) {
				fireDone();
				return;
			}
			if (storeClient) {
				// An unavailable store is a steady state (Android pre-Play-Billing) —
				// render the honest note instead of an offer that can never load.
				if ((await storeAvailability()) === 'ready') {
					devicePlatform = await storeDevicePlatform();
					await loadOffer();
				} else {
					storeUnavailable = true;
				}
			}
		} catch {
			// If we can't resolve pricing, don't trap onboarding — let them through.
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
			if (storeClient) {
				// Store payment sheet, in place — no navigation, no card form.
				if (!offer) return;
				const res = await purchaseFromStore(offer);
				if (res.outcome === 'purchased') {
					// Celebrate only when the SERVER agrees; a charge the entitlement
					// hasn't caught up with gets the honest "finishing setup" (the
					// receipt retries in the background). Either way the wizard moves
					// on — onboarding is never trapped behind billing.
					if (res.conflict === 'account-mismatch')
						toast.error(
							'This purchase is linked to a different Pendi account. Sign in with that account to use it.'
						);
					else if (res.entitled) {
						toast.success('You’re all set. Pendi AI is on.');
						subscription.celebrateOnEntitlement();
					} else if (res.synced && !subscription.trialEligible && subscription.hasActivePaidSource)
						// The WITHHELD-TRIAL state, not sync lag: the store ran its own
						// free period, but this identity's one trial is spent — the server
						// withholds AI until the store's free period ends and billing
						// starts, so never promise "in a moment" for a week-long wait. No
						// celebration: AI stays off for the whole free period.
						toast.info(
							`Subscription confirmed. Your one free trial was already used, so Pendi AI turns on when the store's free period ends and billing starts. Cancel before then in your ${storeName} subscriptions if you don't want that.`
						);
					else {
						// Paid but the grant trails the charge — arm the celebration so it
						// fires when the subscription.changed SSE re-hydrates entitlement.
						subscription.celebrateOnEntitlement();
						toast.info("Payment received – we're finishing setup. Pendi AI unlocks in a moment.");
					}
					fireDone();
				} else if (res.outcome === 'pending') {
					// Ask to Buy: the approval lands later via the purchase-updated
					// listener; onboarding continues on Free in the meantime.
					toast.info('Waiting for approval. Pendi AI unlocks as soon as it lands.');
					fireDone();
				} else if (res.outcome === 'already-subscribed') {
					// Same store, still owning the sub — its manage sheet is the one
					// compliant affordance; never a second charge. Continue on.
					toast.info(`You already have a subscription through ${storeName}.`);
					await manageStoreSubscriptions();
				}
				// 'cancelled' — the user closed the sheet; stay right here.
				return;
			}
			// Persist the in-progress wizard BEFORE the redirect wipes the page, so the
			// return lands the user back at step 2 with their identity intact.
			onBeforeCheckout?.();
			// `onboarding` origin → the return screen celebrates, then re-enters the
			// wizard, never yanking a first-time user off to the Pendi tab.
			await startCheckout('pendi', 'onboarding');
			// On web, startCheckout navigates this tab to hosted checkout — nothing
			// runs past here. On native it opened the SYSTEM browser and we're
			// still on screen: switch to the waiting state so the CTA can't go
			// stale (or mint a second checkout) while the purchase completes.
			if (runtime.openExternal()) awaitingExternal = true;
		} catch (e) {
			if (e instanceof StorePurchaseBlockedError) {
				// A DIFFERENT method owns the sub: purchaseFromStore hydrated before
				// throwing, so `blocked` re-renders this step into the block state
				// with the right affordance — the toast just explains the click.
				toast.info("You already have a subscription. Manage it where it's billed.");
				return;
			}
			toast.error((e as Error).message || "Couldn't start the trial just now.");
		} finally {
			starting = false;
		}
	}

	/** Re-open the browser checkout from the waiting card. The purchase may have
	 *  JUST completed (this client's view lags the server by a few seconds), so
	 *  re-read first: a paid user gets continued by the entitle-effect above,
	 *  never a second checkout — or worse, an unrequested billing-portal tab
	 *  (startCheckout's already-subscribed path opens the portal). */
	async function reopen() {
		starting = true;
		try {
			await subscription.hydrate();
			if (subscription.aiEntitled) return; // the entitle-effect takes it from here
		} catch {
			/* stale view is fine; worst case the server 409s below */
		} finally {
			starting = false;
		}
		await trial();
	}

	/** Mandatory store affordance: reattach a sub this store account already has
	 *  (reinstall, new device) — never a fresh charge. */
	async function restore() {
		restoring = true;
		try {
			const res = await restoreFromStore(offer?.platform);
			if (res.entitled) {
				toast.success('Subscription restored. Pendi AI is on.');
				subscription.celebrateOnEntitlement();
				fireDone();
			} else if (res.found) {
				// The store has a purchase the server couldn't confirm just now —
				// honest copy + arm the celebration for when it lands, rather than the
				// misleading "nothing to restore". The wizard still moves on.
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

<!-- Only ever paint the paywall once we KNOW it's enabled. While the config is
     loading (null) or disabled (self-hosted / payments unconfigured → onMount
     continues past this step), show a neutral loader so no upsell flashes. -->
{#if config?.enabled}
	<div class="space-y-8">
		<header class="space-y-3">
			<div class="flex size-12 items-center justify-center rounded-full bg-primary/10">
				<Sparkles class="size-6 text-primary" />
			</div>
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
						? "A free trial isn't available here – it's one per person, and it's been used. Subscribe to keep Pendi AI shaping your days, and the rest of Pendi works either way."
						: "You've already used your free trial. Subscribe to keep Pendi AI shaping your days, and the rest of Pendi works either way."}
				{:else if resuming}
					Your free trial is still open – it runs until {chargeDate}. Pendi AI shapes your days
					around you, and the rest of Pendi works either way.
				{:else}
					Invest in your days up front. Pendi AI shapes them around you, and the rest of Pendi works
					either way.
				{/if}
			</p>
		</header>

		<!-- What you get. A plain list, not a card grid: icon chip + a warm line each. -->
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

		<!-- How the trial works: a timeline rail (chip + 1px connector), which IS the
		     required charge disclosure — what unlocks now, the reminder, the charge.
		     An exhausted returning user has no free window, so they get a plain
		     subscribe disclosure instead of a trial timeline. With no working store
		     there is nothing to disclose (or sell) — the honest note below stands in.
		     A blocked user (another billing method still owns the sub) gets the
		     single-biller block card with its one compliant manage affordance. -->
		{#if blocked && clientKind}
			<SubscriptionBlock client={clientKind} />
		{:else if offerPending}
			<!-- Verdict unknown while the store answers: a neutral placeholder, never
			     the exhausted claim or an empty "/mo" price. On a failed load the
			     retry card below stands alone. -->
			{#if !offerFailed}
				<div
					class="flex min-h-24 items-center justify-center rounded-xl border p-4 sm:p-5"
					aria-live="polite"
				>
					<div
						class="size-5 animate-spin rounded-full border-2 border-muted border-t-primary motion-reduce:animate-none"
						aria-label="Loading the store offer"
					></div>
				</div>
			{/if}
		{:else if !storeUnavailable}
			<div class="rounded-xl border p-4 sm:p-5">
				{#if exhausted}
					<p class="text-sm font-medium">{price}/{interval}, cancel anytime</p>
					<p class="mt-2 text-sm text-muted-foreground">
						{#if storeClient}
							A free trial isn't available here (it's one per person, and it's been used). Subscribe
							to turn Pendi AI on – you're billed {price}/{interval} through
							{storeName} and can cancel anytime in your {storeName} subscriptions.
						{:else}
							No free trial this time, it's already been used. Subscribe to turn Pendi AI back on.
							Your card is charged {price}/{interval} and you can cancel anytime in Settings.
						{/if}
					</p>
				{:else}
					<p class="text-sm font-medium">
						{#if resuming}
							{trialDays} {trialDays === 1 ? 'day' : 'days'} of trial left, then {price}/{interval}
						{:else}
							{trialDays}-day free trial, then {price}/{interval}
						{/if}
					</p>
					<ol class="mt-4">
						{#each milestones as m, i (m.title)}
							{@const Icon = m.icon}
							<li class="flex gap-3.5">
								<div class="flex flex-col items-center">
									<span
										class="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"
									>
										<Icon class="size-4.5" />
									</span>
									{#if i < milestones.length - 1}
										<span class="my-1 w-px flex-1 bg-border" aria-hidden="true"></span>
									{/if}
								</div>
								<div class="pt-1.5 {i < milestones.length - 1 ? 'pb-5' : ''}">
									<p class="text-sm font-medium leading-none">{m.title}</p>
									<p class="mt-1.5 text-sm text-muted-foreground">{m.sub}</p>
								</div>
							</li>
						{/each}
					</ol>
				{/if}
				{#if auth.user?.email}
					<!-- OAuth signups may not know which email their provider handed us;
				     receipts and reminders go there, so say it plainly. -->
					<p class="mt-1 border-t pt-3 text-xs text-muted-foreground">
						Receipts and reminders go to
						<span class="font-medium text-foreground">{auth.user.email}</span>.
					</p>
				{/if}
			</div>
		{/if}

		<div class="space-y-2.5">
			{#if blocked}
				<!-- No buy CTA while another method owns the sub; the block card above
				     carries the manage affordance, and skip/code keep working. -->
			{:else if storeUnavailable}
				<!-- The honest no-store state: nothing transient to retry, and a store
				     client never falls back to web checkout (anti-steering). Skip and
				     the access code (reviewers/testers) remain. -->
				<div class="rounded-xl border p-4 text-center">
					<p class="text-sm text-muted-foreground">
						Subscriptions aren't available in this version of the app yet.
					</p>
				</div>
			{:else}
				{#if storeClient && offerFailed}
					<!-- A store client NEVER falls back to web checkout (anti-steering) —
					     the store being unreachable gets a retry, and skip/code remain. -->
					<div class="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-center">
						<p class="text-sm">We couldn't reach {storeName} just now.</p>
						<Button class="mt-2" variant="outline" size="sm" onclick={loadOffer}>Try again</Button>
					</div>
				{/if}
				{#if awaitingExternal}
					<!-- Checkout continues in the system browser; this screen follows
					     the entitlement (SSE / focus re-hydrate / poll) and moves on
					     by itself. "Maybe later" below stays live the whole time. -->
					<div role="status" class="space-y-2 rounded-lg border p-4 text-center">
						<div class="flex items-center justify-center gap-2.5">
							<div
								class="size-4 animate-spin rounded-full border-2 border-muted border-t-primary motion-reduce:animate-none"
								aria-hidden="true"
							></div>
							<p class="text-sm font-medium">Finishing up in your browser</p>
						</div>
						<p class="text-xs text-muted-foreground">
							Complete the checkout there. This screen continues on its own the moment it's done.
						</p>
						<button
							type="button"
							class="mx-auto block text-xs text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline disabled:opacity-50"
							onclick={reopen}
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
							Subscribe for {price}/{interval}
						{:else if resuming}
							Resume free trial
						{:else}
							Start {trialDays}-day free trial
						{/if}
					</Button>
					{#if !offerPending}
						<p class="text-center text-xs text-muted-foreground">
							{#if exhausted}
								{storeClient
									? `Cancel anytime in your ${storeName} subscriptions.`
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
		</div>

		<div class="flex justify-center border-t pt-5">
			<Button type="button" variant="ghost" onclick={later} disabled={skipping}>
				Maybe later, continue on Free
			</Button>
		</div>
	</div>
{:else}
	<!-- Loading (or about to self-skip). The escape must exist HERE too: a slow
	     config fetch would otherwise trap the user with no back and no skip. -->
	<div class="flex min-h-40 flex-col items-center justify-center gap-6" aria-live="polite">
		<div
			class="size-6 animate-spin rounded-full border-2 border-muted border-t-primary motion-reduce:animate-none"
			aria-label="Loading"
		></div>
		<Button type="button" variant="ghost" onclick={later} disabled={skipping}>
			Maybe later, continue on Free
		</Button>
	</div>
{/if}
