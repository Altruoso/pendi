<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { DateFormatter, getLocalTimeZone, today } from '@internationalized/date';
	import type { PublicBillingConfig } from '@pendi/types';
	import { Sparkles, KeyRound } from '@lucide/svelte';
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
		stepLabels = [],
		stepIndex = 0
	}: {
		/** Continue into the app — called on skip and on a successful code redeem.
		 *  (Starting the trial navigates to hosted checkout instead.) */
		onDone: () => void;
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
	const chargeDate = $derived.by(() => {
		if (!config) return '';
		const d = today(getLocalTimeZone()).add({ days: config.trialDays });
		return df.format(d.toDate(getLocalTimeZone()));
	});

	onMount(async () => {
		try {
			config = await api.getPublicBillingConfig();
			// Paywall disabled (self-hosted / off) → nothing to sell; continue.
			if (!config.enabled) onDone();
		} catch {
			// If we can't resolve pricing, don't trap onboarding — let them in.
			onDone();
		}
	});

	async function trial() {
		starting = true;
		try {
			// `onboarding` origin → the return screen celebrates here and continues
			// the wizard, never yanking a first-time user off to the Pendi tab.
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
			<h1 class="font-display text-3xl font-semibold tracking-tight">Start your free trial</h1>
			<p class="text-muted-foreground">
				Pendi AI plans your day, fills your forms, and keeps your life in one place. Try it free.
				The rest of Pendi works either way.
			</p>
		</header>

		<div class="rounded-xl border p-4">
			{#if config}
				<p class="text-sm font-medium">
					{config.trialDays}-day free trial, then {price}/{interval}
				</p>
				<!-- The required charge disclosure. Middot separators, no em dashes. -->
				<p class="mt-1.5 text-sm text-muted-foreground">
					{config.trialDays}-day free trial · your card is charged {price} on {chargeDate} unless you
					cancel · we'll remind you 3 days before and daily until then · cancel anytime in Settings.
				</p>
				{#if auth.user?.email}
					<!-- OAuth signups may not know which email their provider handed us;
					     receipts and reminders go there, so say it plainly. -->
					<p class="mt-1.5 text-xs text-muted-foreground">
						Receipts and reminders go to
						<span class="font-medium text-foreground">{auth.user.email}</span>.
					</p>
				{/if}
			{:else}
				<div class="h-10 animate-pulse rounded-md bg-muted"></div>
			{/if}
		</div>

		<div class="space-y-3">
			<Button class="w-full" onclick={trial} disabled={starting || !config}>
				{starting ? 'Opening checkout…' : `Start ${config?.trialDays ?? 7}-day free trial`}
			</Button>

			<Collapsible.Root bind:open={codeOpen}>
				<Collapsible.Trigger
					class="flex items-center gap-1.5 text-xs text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline"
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
