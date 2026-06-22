<script lang="ts">
	// The web shell: theming, fonts, and the runtime config for the shared app
	// (@pendi/app-core) — which provides every page, the nav, and the api layer.
	import './layout.css';
	import favicon from '$lib/assets/favicon.svg';
	import { onMount } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { page } from '$app/state';
	import { PUBLIC_API_URL } from '$env/static/public';
	import { Toaster } from '@pendi/ui/sonner';
	import { initRuntime, auth, health, prefs, connectLive, disconnectLive } from '@pendi/app-core';
	import NavPill from '@pendi/app-core/components/nav-pill';

	// Module scope: configured before any page mounts. The web shell is the
	// simple case — fixed hosted API, localStorage token, window.fetch.
	initRuntime({ apiUrl: () => PUBLIC_API_URL });

	let { children } = $props();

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
		else disconnectLive();
	});

	// The app nav only appears once signed in, and never over the auth screens.
	const authRoutes = ['/onboarding', '/login', '/forgot-password', '/reset', '/auth/callback'];
	const showNav = $derived(auth.isLoggedIn && !authRoutes.includes(page.url.pathname));

	// Toasts at the bottom collide with the floating nav pill on phones —
	// surface them from the top there, keep bottom-right on wide screens.
	const wide = new MediaQuery('(min-width: 640px)');
</script>

<svelte:head><link rel="icon" href={favicon} /></svelte:head>

<Toaster position={wide.current ? 'bottom-right' : 'top-center'} />
{@render children()}
{#if showNav}
	<NavPill />
{/if}
