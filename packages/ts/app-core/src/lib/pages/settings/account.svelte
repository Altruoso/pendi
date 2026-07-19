<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { Button } from '@pendi/ui/button';
	import { LogOut, MailWarning } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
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

	// Resend the account verification email. Unlike the global banner (which only
	// appears where the server requires verification), this settings control shows
	// whenever the email is unverified, so it works in the dev stack too.
	let verifySending = $state(false);
	async function resendVerify() {
		if (!auth.user) return;
		verifySending = true;
		try {
			await auth.resendVerification(auth.user.email);
			toast.success('Verification email sent, check your inbox (and spam).');
		} catch (e) {
			toast.error(e instanceof Error ? e.message : 'Could not resend the verification email.');
		} finally {
			verifySending = false;
		}
	}

	async function logout() {
		// auth.logout() rejects on-device (no server session to end); its own
		// finally clears local state, so navigate regardless (lands on /welcome).
		// On-device this parks the local profile — resumable from /welcome, never
		// deleted — which is why the button reads "Switch profile" there.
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
			<p class="truncate text-sm text-muted-foreground">Your data stays here. Come back anytime.</p>
		{:else}
			<p class="truncate text-sm text-muted-foreground">{auth.user?.email}</p>
		{/if}
	</div>
	<Button variant="outline" size="sm" onclick={logout}>
		<LogOut class="size-4" />
		{onDevice ? 'Switch profile' : 'Log out'}
	</Button>
</div>

{#if !onDevice && auth.emailVerified === false}
	<div
		class="mt-3 flex flex-col gap-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 sm:flex-row sm:items-center sm:justify-between"
	>
		<div class="flex items-start gap-3">
			<MailWarning class="mt-0.5 size-5 shrink-0 text-amber-600" />
			<div class="min-w-0 space-y-0.5">
				<p class="font-medium">Email not verified</p>
				<p class="text-sm break-words text-muted-foreground">
					Verify {auth.user?.email} to keep your account secure. Check your inbox for the link, or resend
					it below.
				</p>
			</div>
		</div>
		<Button
			class="shrink-0"
			variant="outline"
			size="sm"
			onclick={resendVerify}
			disabled={verifySending}
		>
			{verifySending ? 'Sending…' : 'Resend email'}
		</Button>
	</div>
{/if}

{#if !onDevice}
	<LinkedAccounts />
	<SetPassword />
	<BlockedAccounts />
{/if}

<DeleteAccount />
