<script lang="ts">
	// Self-hosted fonts are bundled via layout.css (@fontsource) so they render
	// identically and offline in the Tauri shell. See DESIGN.md.
	import './layout.css';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import favicon from '$lib/assets/favicon.svg';
	import { DEFAULT_API_URL } from '$lib/api';
	import { conn } from '$lib/conn.svelte';

	let { children } = $props();
	let ready = $state(false);

	onMount(async () => {
		await conn.init(DEFAULT_API_URL);
		// Not onboarded → everything funnels into /welcome.
		if (!conn.configured && !page.url.pathname.startsWith('/welcome')) {
			await goto('/welcome', { replaceState: true });
		}
		ready = true;
	});
</script>

<svelte:head><link rel="icon" href={favicon} /></svelte:head>

{#if ready}
	{@render children()}
{:else}
	<div class="grid min-h-svh place-items-center">
		<p class="font-display text-lg font-semibold text-primary">Pendi</p>
	</div>
{/if}
