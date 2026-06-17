<script lang="ts">
	// Connect / disconnect Discord on the account page. Email + password always
	// keeps working; this is purely additive. Better Auth blocks unlinking the
	// last sign-in method server-side — we mirror that here by disabling the
	// button so a Discord-only user can't lock themselves out.
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { toast } from 'svelte-sonner';
	import { Button } from '@pendi/ui/button';
	import * as Avatar from '@pendi/ui/avatar';
	import DiscordButton from '$lib/components/auth/discord-button.svelte';
	import DiscordMark from '$lib/components/auth/discord-mark.svelte';
	import { auth, type DiscordConnection } from '$lib/auth.svelte.js';

	let accounts = $state<{ providerId: string; accountId: string }[]>([]);
	let profile = $state<DiscordConnection | null>(null);
	let loading = $state(true);
	let busy = $state(false);

	const discord = $derived(accounts.find((a) => a.providerId === 'discord'));
	// Any non-Discord provider (e.g. `credential` for email/password) means
	// disconnecting Discord still leaves a way in.
	const hasOtherLogin = $derived(accounts.some((a) => a.providerId !== 'discord'));
	// First letter for the avatar fallback when there's no image.
	const initial = $derived((profile?.name ?? 'D').trim().slice(0, 1).toUpperCase() || 'D');

	async function load() {
		loading = true;
		try {
			accounts = await auth.listLinkedAccounts();
			const d = accounts.find((a) => a.providerId === 'discord');
			// Fetch the Discord profile (avatar/name/handle/email) on demand; null
			// if it can't be retrieved — the card still shows a basic connected state.
			profile = d ? await auth.discordAccountInfo(d.accountId) : null;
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
				<div class="flex min-w-0 items-center gap-3">
					<Avatar.Root class="size-11 shrink-0">
						{#if profile?.avatar}
							<Avatar.Image src={profile.avatar} alt={profile.name} referrerpolicy="no-referrer" />
						{/if}
						<Avatar.Fallback class="bg-[#5865F2] text-white">{initial}</Avatar.Fallback>
					</Avatar.Root>
					<div class="min-w-0">
						<div class="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
							<DiscordMark class="size-3.5 text-[#5865F2]" />
							Discord
						</div>
						<p class="truncate font-medium leading-tight">{profile?.name ?? 'Connected'}</p>
						<p class="truncate text-sm text-muted-foreground">
							{#if profile?.username}@{profile.username}{/if}{#if profile?.username && profile?.email}
								·
							{/if}{profile?.email ?? ''}
						</p>
					</div>
				</div>
				<Button
					variant="outline"
					size="sm"
					class="shrink-0"
					onclick={disconnect}
					disabled={busy || !hasOtherLogin}
				>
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
