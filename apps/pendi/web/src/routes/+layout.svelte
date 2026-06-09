<script lang="ts">
	// Self-hosted fonts are bundled via layout.css (@fontsource) so they render
	// identically on every platform — web and the Tauri shell. See DESIGN.md.
	import './layout.css';
	import favicon from '$lib/assets/favicon.svg';
	import { page } from '$app/state';
	import { Toaster } from '@pendi/ui/sonner';
	import NavPill from '$lib/components/nav-pill.svelte';

	let { children } = $props();
</script>

<svelte:head><link rel="icon" href={favicon} /></svelte:head>

<Toaster />
{@render children()}
{#if page.url.pathname !== '/onboarding'}
	<NavPill />
{/if}
