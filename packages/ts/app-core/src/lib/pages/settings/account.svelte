<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { Button } from '@pendi/ui/button';
	import { LogOut } from '@lucide/svelte';
	import { auth } from '$lib/auth.svelte.js';
	import { runtime } from '$lib/runtime.js';
	import LinkedAccounts from '$lib/components/settings/linked-accounts.svelte';
	import SetPassword from '$lib/components/settings/set-password.svelte';
	import BlockedAccounts from '$lib/components/settings/blocked-accounts.svelte';
	import DeleteAccount from '$lib/components/settings/delete-account.svelte';

	// On-device there is no account, server, or other people: sign-in links,
	// passwords and blocking make no sense, so only the local profile row +
	// erase-this-device remain.
	const onDevice = runtime.mode() === 'on-device';

	async function logout() {
		// auth.logout() rejects on-device (no server session to end); its own
		// finally clears local state, so navigate regardless (lands on /welcome).
		try {
			await auth.logout();
		} catch {
			/* already cleared in logout()'s finally */
		}
		void goto(resolve('/'));
	}
</script>

<header class="mb-8 space-y-1">
	<h1 class="font-display text-2xl font-semibold tracking-tight">
		{onDevice ? 'This device' : 'Account'}
	</h1>
	<p class="text-sm text-muted-foreground">
		{onDevice ? 'Your profile lives only on this device.' : 'Sign-in, security, and your account.'}
	</p>
</header>

<div class="flex items-center justify-between rounded-xl border p-4">
	<div class="min-w-0">
		<p class="font-medium">{onDevice ? 'On this device' : 'Signed in'}</p>
		{#if onDevice}
			<p class="truncate text-sm text-muted-foreground">Nothing leaves this device.</p>
		{:else}
			<p class="truncate text-sm text-muted-foreground">{auth.user?.email}</p>
		{/if}
	</div>
	<Button variant="outline" size="sm" onclick={logout}>
		<LogOut class="size-4" /> Log out
	</Button>
</div>

{#if !onDevice}
	<LinkedAccounts />
	<SetPassword />
	<BlockedAccounts />
{/if}

<DeleteAccount />
