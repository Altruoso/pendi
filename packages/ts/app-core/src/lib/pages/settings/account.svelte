<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { Button } from '@pendi/ui/button';
	import { LogOut } from '@lucide/svelte';
	import { auth } from '$lib/auth.svelte.js';
	import LinkedAccounts from '$lib/components/settings/linked-accounts.svelte';
	import SetPassword from '$lib/components/settings/set-password.svelte';
	import BlockedAccounts from '$lib/components/settings/blocked-accounts.svelte';
	import DeleteAccount from '$lib/components/settings/delete-account.svelte';

	async function logout() {
		await auth.logout();
		void goto(resolve('/'));
	}
</script>

<h1 class="mb-6 font-display text-2xl font-semibold tracking-tight">Account</h1>

<div class="flex items-center justify-between rounded-xl border p-4">
	<div class="min-w-0">
		<p class="font-medium">Signed in</p>
		<p class="truncate text-sm text-muted-foreground">{auth.user?.email}</p>
	</div>
	<Button variant="outline" size="sm" onclick={logout}>
		<LogOut class="size-4" /> Log out
	</Button>
</div>

<LinkedAccounts />

<SetPassword />

<BlockedAccounts />

<DeleteAccount />
