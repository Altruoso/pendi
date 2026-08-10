<script lang="ts">
	// A calm, persistent nudge for signed-in users whose email isn't verified yet,
	// with a one-tap resend. Self-gating: it renders nothing unless the current
	// hosted session is unverified AND this server actually requires verification
	// (so dev builds, where verification is off, never nag). Mounted once in the
	// shared app shell, so it rides above every authenticated page on web + native.
	import { onMount } from 'svelte';
	import { auth } from '$lib/auth.svelte.js';
	import { errorMessage } from '$lib/error-message.js';
	import { ACCOUNT_ERROR } from '$lib/account-copy.js';
	import { Button } from '@pendi/ui/button';
	import { Mail } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';

	// `emailVerificationRequired` ships on /oauth/providers, which is normally only
	// fetched on the auth screens, so trigger the (idempotent) fetch here too.
	onMount(() => {
		void auth.ensureSocialProviders();
	});

	// `emailVerified === false` (not just falsy) so an unknown/unloaded flag never
	// nags; combined with the server-side "required" flag it stays hidden in dev.
	const show = $derived(
		auth.loaded &&
			auth.isLoggedIn &&
			auth.socialProviders.emailVerificationRequired &&
			auth.emailVerified === false
	);

	let sending = $state(false);
	async function resend() {
		if (!auth.user) return;
		sending = true;
		try {
			await auth.resendVerification(auth.user.email);
			toast.success('Verification email sent, check your inbox (and spam).');
		} catch (e) {
			toast.error(errorMessage(e, ACCOUNT_ERROR.resendVerification));
		} finally {
			sending = false;
		}
	}
</script>

{#if show}
	<div
		aria-live="polite"
		class="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-primary/15 bg-primary/5 px-4 py-2.5"
	>
		<Mail class="size-4 shrink-0 text-primary" />
		<p class="min-w-0 flex-1 break-words text-sm text-muted-foreground">
			Please verify your email to keep your account safe and stay in the loop. We sent a link to
			<span class="font-medium text-foreground">{auth.user?.email}</span>.
		</p>
		<Button variant="outline" size="sm" onclick={resend} disabled={sending}>
			{sending ? 'Sending…' : 'Resend email'}
		</Button>
	</div>
{/if}
