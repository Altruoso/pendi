<script lang="ts">
	// The web shell: theming, fonts, and the runtime config for the shared app
	// (@pendi/app-core) — which provides every page, the nav, and the api layer.
	import './layout.css';
	import favicon from '$lib/assets/favicon.svg';
	import { onMount } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { page } from '$app/state';
	import { goto, onNavigate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { PUBLIC_API_URL } from '$env/static/public';
	import { Toaster } from '@pendi/ui/sonner';
	import {
		initRuntime,
		browserGeoBridge,
		auth,
		health,
		prefs,
		connectLive,
		disconnectLive,
		ensureOnboarded,
		resetOnboardingStatus
	} from '@pendi/app-core';
	import AppShell from '@pendi/app-core/components/app-shell';

	// Module scope: configured before any page mounts. The web shell is the
	// simple case — fixed hosted API, localStorage token, window.fetch.
	//
	// `geo` is the browser's own geolocation, and it is injected HERE rather than
	// defaulted in app-core on purpose: the native webviews expose
	// `navigator.geolocation` and then never answer it, so a shared default would
	// offer "Use my current location" on a phone and hang until it timed out. The
	// shells that can locate say so; the ones that can't stay silent.
	initRuntime({ apiUrl: () => PUBLIC_API_URL, geo: browserGeoBridge() });

	let { children } = $props();

	// Cross-route View Transitions — a gentle crossfade between Today/Life/Social
	// (and a shared-element morph where pages opt into a transition name). Guarded
	// for support + reduced motion, so it degrades to an instant navigation.
	onNavigate((navigation) => {
		const doc = document as Document & {
			startViewTransition?: (cb: () => Promise<void> | void) => unknown;
		};
		if (
			!doc.startViewTransition ||
			(typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches)
		)
			return;
		return new Promise<void>((resolve) => {
			doc.startViewTransition!(async () => {
				resolve();
				await navigation.complete;
			});
		});
	});

	onMount(() => {
		prefs.init();
		// Health is read-only on the web — the phone syncs its snapshot, the
		// fetch needs the session, so init after the auth restore settles.
		void auth.restore().then(() => health.init());
	});

	// One app-wide SSE stream for the whole signed-in session — owned here, not by
	// any single page — so live updates (messages, who's-sharing, availability)
	// reach every route incl. the contact/circle info pages. Opens on login,
	// closes on logout; connectLive is idempotent + a no-op on standalone modes.
	$effect(() => {
		if (auth.isLoggedIn) connectLive();
		else {
			disconnectLive();
			resetOnboardingStatus();
		}
	});

	// The app nav only appears once signed in, and never over the auth screens.
	// `/onboarding/return` (the Dodo checkout landing) is here too: a checkout
	// begun from the onboarding trial screen returns before the profile is
	// saved — without this the onboarding gate below would bounce it away
	// before the return page can process the result and resume the wizard.
	const authRoutes = [
		'/welcome',
		'/onboarding',
		'/onboarding/return',
		'/login',
		'/forgot-password',
		'/reset',
		'/auth/callback',
		// The mobile Tree Studio handoff lands here (in the system browser) to
		// upload the tree and deep-link back to the app — a transient, chrome-free
		// page, exempt from the nav + the onboarding gate.
		'/tree-return',
		// The App Link fallback page (hit only when a verified https App Link did
		// NOT intercept): re-emits the pendi:// custom scheme. Also chrome-free.
		'/link/tree/planted'
	];
	// Chat conversation views are immersive — hide the nav there so the floating
	// pill never sits over the composer; it returns on the chat list + elsewhere.
	const onChat = $derived(
		page.url.pathname.startsWith('/social/f/') || page.url.pathname.startsWith('/social/c/')
	);
	const showNav = $derived(auth.isLoggedIn && !authRoutes.includes(page.url.pathname) && !onChat);
	// The user's app-wide background follows every signed-in surface — including
	// the immersive chat views the nav pill hides on — never the auth screens.
	const showBackground = $derived(auth.isLoggedIn && !authRoutes.includes(page.url.pathname));

	// Routes a signed-in-but-not-onboarded account may still see: the auth screens
	// (avoid a redirect loop) and the legal docs (opened during the consent step).
	const gateExempt = [...authRoutes, '/privacy', '/terms'];

	// Send a signed-in account with no saved profile (hasn't finished onboarding,
	// so never accepted Privacy/Terms) to /onboarding before it can reach the app
	// — closes the social-login-from-login path that skips consent. Fail open on a
	// fetch error so a network blip never traps the user.
	$effect(() => {
		const path = page.url.pathname;
		if (!auth.loaded || !auth.isLoggedIn || gateExempt.includes(path)) return;
		let cancelled = false;
		void ensureOnboarded()
			.then((complete) => {
				if (!cancelled && !complete) goto(resolve('/onboarding'));
			})
			.catch(() => {
				/* fail open — don't redirect on a failed profile fetch */
			});
		return () => {
			cancelled = true;
		};
	});

	// Toasts at the bottom collide with the floating nav pill on phones —
	// surface them from the top there, keep bottom-right on wide screens.
	const wide = new MediaQuery('(min-width: 640px)');
</script>

<svelte:head><link rel="icon" href={favicon} /></svelte:head>

<Toaster position={wide.current ? 'bottom-right' : 'top-center'} />
<AppShell {showNav} {showBackground}>
	{@render children()}
</AppShell>
