<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import type { PublicBillingConfig } from '@pendi/types';
	import { Sparkles, KeyRound } from '@lucide/svelte';
	import { Button } from '@pendi/ui/button';
	import { Input } from '@pendi/ui/input';
	import * as Collapsible from '@pendi/ui/collapsible';
	import { api } from '$lib/api.js';
	import {
		subscription,
		startCheckout,
		formatBillingPrice,
		billingIntervalShort
	} from '$lib/subscription.svelte.js';

	// A warm upsell for the hosted-AI paywall — never a raw "unavailable". Shown
	// where an AI surface needs a subscription the user doesn't have. Offers the
	// free trial (Dodo hosted checkout) and an access-code path (reviewer/tester).
	// AI is a feature, never a gate: the deterministic app already works — this
	// only turns the AI accelerator on.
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

	// Trial framing adapts to the identity's cumulative budget so we never over- or
	// under-promise: a first-timer gets the full free trial; a returning user with
	// budget left gets their REMAINING window; an exhausted/abuse identity is shown
	// a plain subscribe (the server would deny a fresh trial anyway).
	const eligible = $derived(subscription.trialEligible);
	const prior = $derived(subscription.priorTrial);
	const partialDays = $derived.by(() => {
		if (!prior || prior.exhausted || !config) return 0;
		return Math.min(config.trialDays, Math.max(1, Math.round(prior.remainingMs / 86_400_000)));
	});
	// Can still start a (possibly shortened) free trial: a first-timer, or a
	// returning user whose cumulative window isn't spent yet.
	const canTrial = $derived(eligible || partialDays > 0);
	const ctaLabel = $derived(canTrial ? 'Start free trial' : 'Subscribe');
	const priceLine = $derived.by(() => {
		if (!config?.enabled) return '';
		const p = formatBillingPrice(config.price);
		const per = billingIntervalShort(config.price);
		if (eligible) return `${config.trialDays}-day free trial, then ${p}/${per}. Cancel anytime.`;
		if (partialDays > 0)
			return `${partialDays} ${partialDays === 1 ? 'day' : 'days'} of trial left, then ${p}/${per}. Cancel anytime.`;
		return `${p}/${per}. Cancel anytime.`;
	});

	onMount(async () => {
		try {
			config = await api.getPublicBillingConfig();
		} catch {
			// The price line just stays hidden; the trial button still works.
		}
	});

	async function trial() {
		starting = true;
		try {
			await startCheckout('pendi');
			// startCheckout navigates away on success; if it returns, nothing opened.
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
	<div class="flex size-12 items-center justify-center rounded-full bg-primary/10">
		<Sparkles class="size-6 text-primary" />
	</div>
	<h2 class="mt-3 font-display text-xl font-semibold tracking-tight">{title}</h2>
	<p class="mt-2 max-w-sm text-sm text-muted-foreground">{blurb}</p>

	{#if priceLine}
		<p class="mt-3 text-sm font-medium">{priceLine}</p>
	{/if}

	<Button class="mt-5" onclick={trial} disabled={starting}>
		{starting ? 'Opening…' : ctaLabel}
	</Button>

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
