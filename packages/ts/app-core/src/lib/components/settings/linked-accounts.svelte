<script lang="ts">
	// Connect / disconnect Discord on the account page. Email + password always
	// keeps working; this is purely additive. Better Auth blocks unlinking the
	// last sign-in method server-side — we mirror that here by disabling the
	// button so a Discord-only user can't lock themselves out.
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { toast } from 'svelte-sonner';
	import { Button } from '@pendi/ui/button';
	import DiscordButton from '$lib/components/auth/discord-button.svelte';
	import { auth } from '$lib/auth.svelte.js';

	let accounts = $state<{ providerId: string; accountId: string }[]>([]);
	let loading = $state(true);
	let busy = $state(false);

	const discord = $derived(accounts.find((a) => a.providerId === 'discord'));
	// Any non-Discord provider (e.g. `credential` for email/password) means
	// disconnecting Discord still leaves a way in.
	const hasOtherLogin = $derived(accounts.some((a) => a.providerId !== 'discord'));

	async function load() {
		loading = true;
		try {
			accounts = await auth.listLinkedAccounts();
		} catch (e) {
			toast.error(e instanceof Error ? e.message : 'Could not load linked accounts');
		} finally {
			loading = false;
		}
	}

	async function connect() {
		busy = true;
		try {
			// Web navigates the tab to Discord and back; native opens the browser.
			await auth.linkDiscord();
		} catch (e) {
			toast.error(e instanceof Error ? e.message : 'Could not connect Discord');
			busy = false;
		}
	}

	async function disconnect() {
		if (!discord) return;
		busy = true;
		try {
			await auth.unlinkDiscord(discord.accountId);
			toast.success('Discord disconnected.');
			await load();
		} catch (e) {
			toast.error(e instanceof Error ? e.message : 'Could not disconnect Discord');
		} finally {
			busy = false;
		}
	}

	onMount(() => {
		// Web linking returns here with ?linked=discord — confirm it landed.
		if (page.url.searchParams.get('linked') === 'discord') toast.success('Discord connected.');
		void load();
	});
</script>

<section class="mt-10 space-y-3">
	<div class="space-y-1">
		<h2 class="font-medium">Connected accounts</h2>
		<p class="text-sm text-muted-foreground">
			Link Discord to sign in with one tap. Your email and password keep working either way.
		</p>
	</div>

	<div class="rounded-xl border p-4">
		{#if loading}
			<p class="text-sm text-muted-foreground">Loading…</p>
		{:else if discord}
			<div class="flex items-center justify-between gap-3">
				<div class="min-w-0">
					<p class="font-medium">Discord</p>
					<p class="text-sm text-muted-foreground">Connected</p>
				</div>
				<Button variant="outline" size="sm" onclick={disconnect} disabled={busy || !hasOtherLogin}>
					Disconnect
				</Button>
			</div>
			{#if !hasOtherLogin}
				<p class="mt-2 text-xs text-muted-foreground">
					This is your only way to sign in, so it can't be disconnected.
				</p>
			{/if}
		{:else}
			<DiscordButton label="Connect Discord" loading={busy} onclick={connect} />
		{/if}
	</div>
</section>
