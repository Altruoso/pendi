<script lang="ts">
	// Landing page for the token → session bridge. Two callers arrive here:
	//  - OAuth: the bridge bounces the session token in the fragment (`#token=…`).
	//  - Native handoff (e.g. iOS "grow a tree"): a single-use one-time token
	//    (`#ott=…`) plus a `next=` path to forward to once logged in.
	// We adopt the session, scrub the fragment, then move the user on — to `next`
	// when present (guarded), else new social users into onboarding (which
	// auto-skips the account step when already signed in), everyone else home.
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
		const ott = hash.get('ott');
		const err = hash.get('error');
		const next = hash.get('next');
		const isNew = new URLSearchParams(location.search).get('new') === '1';
		// Drop the fragment so the token never lingers in the URL or history.
		history.replaceState(null, '', location.pathname);

		// Only same-origin relative paths may be forwarded to (guards open-redirect:
		// reject absolute URLs and protocol-relative `//host`). The handoff target
		// (the Tree Studio) is a static top-level page, not an app route, so it's
		// navigated with `location`, not SvelteKit's goto.
		const safeNext = next && next.startsWith('/') && !next.startsWith('//') ? next : null;

		const messageFor = (code: string | null) =>
			code === 'account_not_linked'
				? 'An account with that email already exists. Log in, then connect it from Settings → Account.'
				: 'Sign-in didn’t finish. Try again, or use your email and password.';
		const fail = (code: string | null = null) => {
			toast.error(messageFor(code));
			return goto(resolve('/login'));
		};
		if (err || (!token && !ott)) {
			await fail(err);
			return;
		}
		try {
			const ok = ott
				? await auth.completeOneTimeToken(ott)
				: await auth.completeOAuth(token as string);
			if (!ok) {
				await fail();
				return;
			}
			if (safeNext) {
				location.href = safeNext;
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
