<script lang="ts">
	// The native shell: connection store, runtime wiring for the shared app
	// (@pendi/app-core), biometric gate, and the /welcome funnel. Pages, nav,
	// and the api layer all come from app-core — same as the web shell.
	import './layout.css';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { MediaQuery } from 'svelte/reactivity';
	import favicon from '$lib/assets/favicon.svg';
	import { Toaster } from '@pendi/ui/sonner';
	import { Button } from '@pendi/ui/button';
	import { auth, health, prefs } from '@pendi/app-core';
	import NavPill from '@pendi/app-core/components/nav-pill';
	import { DEFAULT_API_URL } from '$lib/api';
	import { conn } from '$lib/conn.svelte';
	import { initNativeRuntime } from '$lib/runtime';
	import { ensureUnlocked } from '$lib/lock';

	let { children } = $props();
	let ready = $state(false);
	let locked = $state(false);

	async function unlock() {
		locked = !(await ensureUnlocked());
	}

	onMount(async () => {
		await conn.init(DEFAULT_API_URL);
		await initNativeRuntime();
		prefs.init();
		void health.init(); // non-blocking; inert off mobile
		if (conn.configured) {
			if (conn.mode !== 'local') void auth.restore();
			// Mobile-only biometric gate; instant pass-through on desktop.
			await unlock();
		}
		ready = true;
	});

	// Reactive funnel: any unconfigured state (fresh install, logout via the
	// shared NavPill → token.clear → conn.reset) lands on /welcome.
	const onWelcome = $derived(page.url.pathname.startsWith('/welcome'));
	const onLink = $derived(page.url.pathname.startsWith('/link'));
	$effect(() => {
		if (ready && !conn.configured && !onWelcome && !onLink) {
			void goto('/welcome', { replaceState: true });
		}
	});

	// The shared nav, once there's something to navigate: a signed-in remote
	// session or a local profile.
	const showNav = $derived(
		ready && conn.configured && !onWelcome && !onLink && (auth.isLoggedIn || conn.mode === 'local')
	);

	const wide = new MediaQuery('(min-width: 640px)');
</script>

<svelte:head><link rel="icon" href={favicon} /></svelte:head>

<Toaster
	position={wide.current ? 'bottom-right' : 'top-center'}
	mobileOffset={{ top: 'calc(env(safe-area-inset-top, 0px) + 12px)' }}
/>

{#if !ready}
	<div class="grid min-h-[calc(100svh-env(safe-area-inset-top))] place-items-center">
		<p class="font-display text-lg font-semibold text-primary">Pendi</p>
	</div>
{:else if locked}
	<div class="grid min-h-[calc(100svh-env(safe-area-inset-top))] place-items-center px-5">
		<div class="space-y-4 text-center">
			<p class="font-display text-lg font-semibold text-primary">Pendi</p>
			<p class="text-sm text-muted-foreground">Locked</p>
			<Button type="button" onclick={unlock}>Unlock</Button>
		</div>
	</div>
{:else}
	{@render children()}
	{#if showNav}
		<NavPill />
	{/if}
{/if}
