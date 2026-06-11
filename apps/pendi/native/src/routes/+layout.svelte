<script lang="ts">
	// Self-hosted fonts are bundled via layout.css (@fontsource) so they render
	// identically and offline in the Tauri shell. See DESIGN.md.
	import './layout.css';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import favicon from '$lib/assets/favicon.svg';
	import { Button } from '@pendi/ui/button';
	import { DEFAULT_API_URL } from '$lib/api';
	import { conn } from '$lib/conn.svelte';
	import { ensureUnlocked } from '$lib/lock';

	let { children } = $props();
	let ready = $state(false);
	let locked = $state(false);

	async function unlock() {
		locked = !(await ensureUnlocked());
	}

	onMount(async () => {
		await conn.init(DEFAULT_API_URL);
		// Not onboarded → everything funnels into /welcome.
		if (!conn.configured && !page.url.pathname.startsWith('/welcome')) {
			await goto('/welcome', { replaceState: true });
		} else if (conn.configured) {
			// Configured devices get the biometric gate (mobile only; instant
			// pass-through on desktop or without enrolled biometrics).
			await unlock();
		}
		ready = true;
	});
</script>

<svelte:head><link rel="icon" href={favicon} /></svelte:head>

{#if !ready}
	<div class="grid min-h-svh place-items-center">
		<p class="font-display text-lg font-semibold text-primary">Pendi</p>
	</div>
{:else if locked}
	<div class="grid min-h-svh place-items-center px-5">
		<div class="space-y-4 text-center">
			<p class="font-display text-lg font-semibold text-primary">Pendi</p>
			<p class="text-sm text-muted-foreground">Locked</p>
			<Button type="button" onclick={unlock}>Unlock</Button>
		</div>
	</div>
{:else}
	{@render children()}
{/if}
