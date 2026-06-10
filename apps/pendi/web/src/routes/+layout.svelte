<script lang="ts">
	// Self-hosted fonts are bundled via layout.css (@fontsource) so they render
	// identically on every platform — web and the Tauri shell. See DESIGN.md.
	import './layout.css';
	import favicon from '$lib/assets/favicon.svg';
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { Toaster } from '@pendi/ui/sonner';
	import NavPill from '$lib/components/nav-pill.svelte';
	import { auth } from '$lib/auth.svelte';
	import { prefs } from '$lib/prefs.svelte';

	let { children } = $props();

	onMount(() => {
		prefs.init();
		void auth.restore();
	});

	// The app nav only appears once signed in, and never over the auth screens.
	const authRoutes = ['/onboarding', '/login', '/forgot-password', '/reset'];
	const showNav = $derived(auth.isLoggedIn && !authRoutes.includes(page.url.pathname));
</script>

<svelte:head><link rel="icon" href={favicon} /></svelte:head>

<Toaster />
{@render children()}
{#if showNav}
	<NavPill />
{/if}
