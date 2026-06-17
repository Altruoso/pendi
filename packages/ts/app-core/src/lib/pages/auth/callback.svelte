<script lang="ts">
	// Landing page for the OAuth → bearer bridge. The bridge bounced us here with
	// the session token in the URL fragment (`#token=…`); we adopt it, scrub the
	// fragment, and move the user on — new social users (Discord, Google) into
	// onboarding (which auto-skips the account step when already signed in),
	// everyone else home.
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { toast } from 'svelte-sonner';
	import { auth } from '$lib/auth.svelte.js';
	import { syncProfileFromProvider } from '$lib/profile.js';

	let message = $state('Finishing sign-in…');

	onMount(async () => {
		const hash = new URLSearchParams(location.hash.replace(/^#/, ''));
		const token = hash.get('token');
		const err = hash.get('error');
		const isNew = new URLSearchParams(location.search).get('new') === '1';
		// Drop the fragment so the token never lingers in the URL or history.
		history.replaceState(null, '', location.pathname);

		const messageFor = (code: string | null) =>
			code === 'account_not_linked'
				? 'An account with that email already exists. Log in, then connect it from Settings → Account.'
				: 'Sign-in didn’t finish. Try again, or use your email and password.';
		const fail = (code: string | null = null) => {
			toast.error(messageFor(code));
			return goto(resolve('/login'));
		};
		if (err || !token) {
			await fail(err);
			return;
		}
		try {
			const ok = await auth.completeOAuth(token);
			if (!ok) {
				await fail();
				return;
			}
			if (isNew) {
				// Seed profile defaults (avatar now; name once onboarding creates the
				// profile) from the provider. Best-effort — never block sign-in.
				try {
					await syncProfileFromProvider();
				} catch {
					/* ignore — onboarding still works */
				}
				await goto(resolve('/onboarding'));
			} else {
				await goto(resolve('/'));
			}
		} catch {
			await fail();
		}
	});
</script>

<main class="grid min-h-svh place-items-center px-5">
	<div class="space-y-2 text-center">
		<p class="font-display text-lg font-semibold text-primary">Pendi</p>
		<p class="text-sm text-muted-foreground">{message}</p>
	</div>
</main>
