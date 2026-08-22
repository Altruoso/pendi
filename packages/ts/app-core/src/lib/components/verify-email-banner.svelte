<script lang="ts">
	// Self-gating: nothing renders unless the hosted session is unverified AND this
	// server requires verification, so dev builds never nag. Mounted once in the
	// shared app shell, above every authenticated page on web and native.
	import { onMount } from 'svelte';
	import { auth } from '$lib/auth.svelte.js';
	import { errorMessage } from '$lib/error-message.js';
	import { ACCOUNT_ERROR } from '$lib/account-copy.js';
	import { Button } from '@pendi/ui/button';
	import { Mail } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';

	// `emailVerificationRequired` ships on /oauth/providers, which is otherwise only
	// fetched on the auth screens. The fetch is idempotent.
	onMount(() => {
		void auth.ensureSocialProviders();
	});

	// `=== false`, not just falsy, so an unloaded flag never nags.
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
