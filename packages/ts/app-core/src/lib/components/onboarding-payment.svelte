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
	import {
		subscription,
		startCheckout,
		formatBillingPrice,
		billingIntervalShort
	} from '$lib/subscription.svelte.js';

	// The onboarding Payment step (new signups only). Offers Pendi AI's free trial
	// via Dodo hosted checkout, with the legally-required charge disclosure, plus an
	// access-code bypass (reviewers/testers) and a "Maybe later" that continues on
	// Free. AI is a feature, never a gate: skipping loses no core capability.
	let {
		onDone,
		onBeforeCheckout,
		stepLabels = [],
		stepIndex = 0
	}: {
		/** Continue past the trial step — called on skip and on a successful code
		 *  redeem. (Starting the trial navigates out to hosted checkout instead.) */
		onDone: () => void;
		/** Called right before the checkout redirect, so the host can persist the
		 *  in-progress onboarding to survive the full-page navigation. */
		onBeforeCheckout?: () => void;
		/** Full progress-bar labels (so the bar matches the wizard's), or [] to hide. */
		stepLabels?: string[];
		/** 0-based index of THIS (payment) step within stepLabels. */
		stepIndex?: number;
	} = $props();

	let config = $state<PublicBillingConfig | null>(null);
	let starting = $state(false);
	let codeOpen = $state(false);
	let code = $state('');
	let redeeming = $state(false);
	let skipping = $state(false);

	const df = new DateFormatter('en', { month: 'long', day: 'numeric', year: 'numeric' });

	const price = $derived(config ? formatBillingPrice(config.price) : '');
	const interval = $derived(config ? billingIntervalShort(config.price) : 'mo');
	const fullTrialDays = $derived(config?.trialDays ?? 7);

	// Returning identity (a prior delete → re-signup): the free-trial budget is
	// cumulative, so we never promise a fresh window. `exhausted` → no free trial
	// left (subscribe to turn AI back on); otherwise shorten the window to what
	// actually remains, so the copy + the charge disclosure stay honest.
	const prior = $derived(subscription.priorTrial);
	const exhausted = $derived(!!prior?.exhausted);
	const returning = $derived(!!prior);
	const trialDays = $derived.by(() => {
		if (!prior || prior.exhausted) return fullTrialDays;
		return Math.min(fullTrialDays, Math.max(1, Math.round(prior.remainingMs / 86_400_000)));
	});
	const reminderInDays = $derived(Math.max(1, trialDays - 3));
	const chargeDate = $derived.by(() => {
		if (!config) return '';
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

	// The trial timeline, doubling as the required charge disclosure: what unlocks
	// now, the reminder before any charge, and exactly when/what you're charged.
	const milestones = $derived([
		{
			icon: Unlock,
			title: 'Today',
			sub: 'Pendi AI unlocks in full, free. Nothing is charged now.'
		},
		{
			icon: Bell,
			title: `In ${reminderInDays} ${reminderInDays === 1 ? 'day' : 'days'}`,
			sub: "We'll remind you the trial is ending, then daily until the last day."
		},
		{
			icon: Star,
			title: `On ${chargeDate}`,
			sub: `Your card is charged ${price}/${interval} unless you cancel first. Cancel anytime in Settings.`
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
			// off), or the user is already entitled (resumed after checkout, or redeemed
			// a code earlier).
			if (!config.enabled || subscription.aiEntitled) onDone();
		} catch {
			// If we can't resolve pricing, don't trap onboarding — let them through.
			onDone();
		}
	});

	async function trial() {
		starting = true;
		try {
			// Persist the in-progress wizard BEFORE the redirect wipes the page, so the
			// return lands the user back at step 2 with their identity intact.
			onBeforeCheckout?.();
			// `onboarding` origin → the return screen celebrates, then re-enters the
			// wizard, never yanking a first-time user off to the Pendi tab.
			await startCheckout('pendi', 'onboarding');
			// startCheckout navigates to hosted checkout on success; it returns here
			// only if nothing opened.
		} catch (e) {
			toast.error((e as Error).message || "Couldn't start the trial just now.");
		} finally {
			starting = false;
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
			onDone();
		} catch {
			toast.error("That code didn't work. Check it and try again.");
		} finally {
			redeeming = false;
		}
	}

	function later() {
		skipping = true;
		onDone();
	}
</script>

<!-- Only ever paint the paywall once we KNOW it's enabled. While the config is
     loading (null) or disabled (self-hosted / payments unconfigured → onMount
     continues past this step), show a neutral loader so no upsell flashes. -->
{#if config?.enabled}
	<div class="space-y-8">
		{#if stepLabels.length}
			<div class="space-y-1.5">
				<div class="flex gap-1.5">
					{#each stepLabels as label, i (label)}
						<div
							class="h-1.5 flex-1 rounded-full {i <= stepIndex ? 'bg-primary' : 'bg-muted'}"
						></div>
					{/each}
				</div>
				<p class="text-xs text-muted-foreground">
					Step {stepIndex + 1} of {stepLabels.length} · {stepLabels[stepIndex]}
				</p>
			</div>
		{/if}

		<header class="space-y-3">
			<div class="flex size-12 items-center justify-center rounded-full bg-primary/10">
				<Sparkles class="size-6 text-primary" />
			</div>
			{#if returning}
				<p class="text-sm font-medium text-primary">Welcome back</p>
			{/if}
			<h1 class="font-display text-3xl font-semibold tracking-tight">
				{#if exhausted}
					Turn Pendi AI back on
				{:else if returning}
					{trialDays} {trialDays === 1 ? 'day' : 'days'} of free trial left
				{:else}
					Try Pendi AI free for {trialDays} days
				{/if}
			</h1>
			<p class="text-muted-foreground">
				{#if exhausted}
					You've already used your free trial on this account. Subscribe to keep Pendi AI shaping
					your days, and the rest of Pendi works either way.
				{:else if returning}
					Your free trial picks up where it left off. Pendi AI shapes your days around you, and the
					rest of Pendi works either way.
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
		     subscribe disclosure instead of a trial timeline. -->
		<div class="rounded-xl border p-4 sm:p-5">
			{#if exhausted}
				<p class="text-sm font-medium">{price}/{interval}, cancel anytime</p>
				<p class="mt-2 text-sm text-muted-foreground">
					No free trial this time, it's already been used on this account. Subscribe to turn Pendi
					AI back on. Your card is charged {price}/{interval} and you can cancel anytime in Settings.
				</p>
			{:else}
				<p class="text-sm font-medium">
					{#if returning}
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

		<div class="space-y-2.5">
			<Button class="w-full" onclick={trial} disabled={starting || !config}>
				{#if starting}
					Opening checkout…
				{:else if exhausted}
					Subscribe for {price}/{interval}
				{:else}
					Start {trialDays}-day free trial
				{/if}
			</Button>
			<p class="text-center text-xs text-muted-foreground">
				{exhausted ? 'Cancel anytime in Settings.' : 'No charge today. Cancel anytime.'}
			</p>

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
	<div class="flex min-h-40 items-center justify-center" aria-live="polite">
		<div
			class="size-6 animate-spin rounded-full border-2 border-muted border-t-primary"
			aria-label="Loading"
		></div>
	</div>
{/if}
