<script lang="ts">
	import { toast } from 'svelte-sonner';
	import { CreditCard, Mail } from '@lucide/svelte';
	import { Button } from '@pendi/ui/button';
	import { api } from '$lib/api.js';
	import { subscription, openBillingPortal } from '$lib/subscription.svelte.js';
	import {
		manageAffordance,
		storeDisplayName,
		type ManageClientKind
	} from '$lib/manage-routing.js';
	import { manageStoreSubscriptions } from '$lib/store-purchase.js';

	// The single-biller block state a purchase surface renders INSTEAD of its
	// buy CTA while a billing method still owns the subscription (it may even be
	// granting nothing right now — a withheld repeat-identity trial still
	// bills). Exactly ONE compliant manage affordance per client × platform —
	// the manage-routing.ts matrix — so a store client never sees an external
	// billing URL. Purely derived from the reactive DTO: the buy CTA returns on
	// its own once a refreshed view shows the old method fully ended.
	let { client }: { client: ManageClientKind } = $props();

	const affordance = $derived(manageAffordance(client, subscription.manageOn));
	let busy = $state(false);

	const explainer = $derived.by(() => {
		const a = affordance;
		if (a.kind === 'portal')
			return "It's billed on the web. Manage or cancel it in the billing portal – a new subscription can only start after this one fully ends.";
		if (a.kind === 'email')
			return subscription.manageOn === 'web'
				? "It's billed on the web. To avoid double billing, it can only be managed there – we can email you a secure management link."
				: 'To avoid double billing, a new subscription can only start after the current one fully ends. We can email you a secure link to manage it.';
		if (a.kind === 'store-sheet')
			return `It's billed through ${storeDisplayName(a.store)}. Manage or cancel it there – a new subscription can only start after it fully ends.`;
		if (a.kind === 'store-link')
			return `It's billed through ${storeDisplayName(a.store)}. Manage or cancel it in your ${storeDisplayName(a.store)} subscriptions – a new subscription can only start after it fully ends.`;
		return `It's billed through ${storeDisplayName(a.store)}. Manage or cancel it on the device you subscribed with – a new subscription can only start after it fully ends.`;
	});

	async function portal() {
		busy = true;
		try {
			await openBillingPortal();
		} catch (e) {
			toast.error((e as Error).message || 'Could not open the billing portal.');
		} finally {
			busy = false;
		}
	}

	async function emailLink() {
		busy = true;
		try {
			const r = await api.sendManagementLink('update_card');
			if (r.sent) toast.success('We emailed you a secure link to manage your subscription.');
			else toast.error('We could not send a management link right now.');
		} catch {
			toast.error('We could not send a management link right now.');
		} finally {
			busy = false;
		}
	}

	async function storeSheet() {
		busy = true;
		try {
			await manageStoreSubscriptions();
		} catch {
			toast.error('Could not open the store subscription settings.');
		} finally {
			busy = false;
		}
	}
</script>

<div class="rounded-xl border p-4 text-left">
	<p class="text-sm font-medium">You already have a Pendi AI subscription</p>
	<p class="mt-1 text-sm text-muted-foreground">{explainer}</p>
	{#if affordance.kind === 'portal'}
		<Button class="mt-3" variant="outline" size="sm" onclick={portal} disabled={busy}>
			<CreditCard class="size-4" />
			{busy ? 'Opening…' : 'Open billing portal'}
		</Button>
	{:else if affordance.kind === 'email'}
		<Button class="mt-3" variant="outline" size="sm" onclick={emailLink} disabled={busy}>
			<Mail class="size-4" />
			{busy ? 'Sending…' : 'Email me a management link'}
		</Button>
	{:else if affordance.kind === 'store-sheet'}
		<Button class="mt-3" variant="outline" size="sm" onclick={storeSheet} disabled={busy}>
			<CreditCard class="size-4" />
			{busy ? 'Opening…' : `Manage in ${storeDisplayName(affordance.store)}`}
		</Button>
	{:else if affordance.kind === 'store-link'}
		<Button
			class="mt-3"
			variant="outline"
			size="sm"
			href={affordance.url}
			target="_blank"
			rel="noreferrer"
		>
			<CreditCard class="size-4" />
			Manage in {storeDisplayName(affordance.store)}
		</Button>
	{/if}
</div>
