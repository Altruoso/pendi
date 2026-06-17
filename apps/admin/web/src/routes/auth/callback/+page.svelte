<script lang="ts">
	// Landing page for the OAuth → bearer bridge. The bridge bounced us here with
	// the session token in the URL fragment (`#token=…`); we adopt it, scrub the
	// fragment, and send the admin to the dashboard. The allowlist (AdminGuard)
	// still decides what they can actually see once inside.
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { toast } from 'svelte-sonner';
	import { auth } from '$lib/auth.svelte';

	onMount(async () => {
		const hash = new URLSearchParams(location.hash.replace(/^#/, ''));
		const token = hash.get('token');
		const err = hash.get('error');
		// Drop the fragment so the token never lingers in the URL or history.
		history.replaceState(null, '', location.pathname);

		const fail = (code: string | null = null) => {
			toast.error(
				code === 'account_not_linked'
					? 'That email is already registered another way. Sign in with your password.'
					: 'Sign-in didn’t finish. Try again, or use your email and password.'
			);
			return goto('/login');
		};
		if (err || !token) {
			await fail(err);
			return;
		}
		try {
			const ok = await auth.completeOAuth(token);
			await (ok ? goto('/') : fail());
		} catch {
			await fail();
		}
	});
</script>

<div class="flex min-h-screen items-center justify-center text-sm text-muted-foreground">
	Finishing sign-in…
</div>
