<script lang="ts">
	import './layout.css';
	import { onMount } from 'svelte';
	import { browser } from '$app/environment';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { Toaster } from '@pendi/ui/sonner';
	import { Button } from '@pendi/ui/button';
	import { LogOut, Search, ShieldCheck } from '@lucide/svelte';
	import { auth } from '$lib/auth.svelte';
	import { live } from '$lib/live.svelte';
	import { NAV_GROUPS, NAV_ITEMS, isNavActive } from '$lib/nav';
	import CommandPalette from '$lib/components/command-palette.svelte';

	let { children } = $props();

	onMount(() => {
		void auth.restore();
	});

	// Open the live-updates SSE stream while signed in; stop on logout/teardown.
	$effect(() => {
		if (browser && auth.isLoggedIn) {
			live.start();
			return () => live.stop();
		}
	});

	// Public pages that render bare (no shell) and aren't gated by the session:
	// the login form and the OAuth callback (which needs to run while logged-out
	// to adopt the bounced token).
	const authPage = $derived(
		page.url.pathname === '/login' || page.url.pathname === '/auth/callback'
	);

	// Redirect once the session check settles.
	$effect(() => {
		if (!auth.loaded) return;
		const path = page.url.pathname;
		if (!auth.isLoggedIn && !authPage) void goto('/login');
		else if (auth.isLoggedIn && path === '/login') void goto('/');
	});

	const isActive = (href: string) => isNavActive(page.url.pathname, href);

	// The handler accepts Cmd or Ctrl; show the glyph that matches the OS.
	const modKey =
		browser && /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent) ? '⌘K' : 'Ctrl K';

	let paletteOpen = $state(false);
	function onKeydown(e: KeyboardEvent) {
		if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
			e.preventDefault();
			paletteOpen = !paletteOpen;
		}
	}

	async function signOut() {
		await auth.logout();
		await goto('/login');
	}
</script>

<svelte:window onkeydown={onKeydown} />

<Toaster position="bottom-right" />

{#if authPage}
	{@render children()}
{:else if !auth.loaded || !auth.isLoggedIn}
	<div class="flex min-h-screen items-center justify-center text-sm text-muted-foreground">
		Loading…
	</div>
{:else}
	<CommandPalette bind:open={paletteOpen} />
	<div class="flex min-h-screen bg-background">
		<aside class="sticky top-0 hidden h-screen w-56 shrink-0 flex-col border-r bg-card sm:flex">
			<div class="flex items-center gap-2 px-4 py-4">
				<ShieldCheck class="size-5 text-primary" />
				<span class="font-semibold">Pendi Admin</span>
			</div>
			<div class="px-2 pb-2">
				<button
					type="button"
					class="flex w-full items-center gap-2 rounded-lg border px-3 py-1.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
					onclick={() => (paletteOpen = true)}
				>
					<Search class="size-3.5" />
					<span class="flex-1 text-left">Search…</span>
					<kbd
						class="pointer-events-none rounded border bg-muted px-1.5 font-mono text-[0.65rem] text-muted-foreground"
					>
						{modKey}
					</kbd>
				</button>
			</div>
			<nav class="min-h-0 flex-1 space-y-3 overflow-y-auto px-2 pb-2">
				{#each NAV_GROUPS as group (group.label)}
					<div class="space-y-0.5">
						<p
							class="px-3 pt-1 text-[0.65rem] font-semibold tracking-wider text-muted-foreground/70 uppercase"
						>
							{group.label}
						</p>
						{#each group.items as item (item.href)}
							{@const Icon = item.icon}
							<a
								href={item.href}
								class="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm {isActive(item.href)
									? 'bg-primary/10 font-medium text-primary'
									: 'text-muted-foreground hover:bg-muted hover:text-foreground'}"
							>
								<Icon class="size-4" />
								{item.label}
							</a>
						{/each}
					</div>
				{/each}
			</nav>
			<div class="border-t p-3">
				<p class="truncate px-1 pb-2 text-xs text-muted-foreground">{auth.user?.email}</p>
				<Button variant="outline" size="sm" class="w-full" onclick={signOut}>
					<LogOut /> Sign out
				</Button>
			</div>
		</aside>

		<div class="flex min-w-0 flex-1 flex-col">
			<header class="flex items-center justify-between border-b bg-card px-4 py-3 sm:hidden">
				<span class="flex items-center gap-2 font-semibold">
					<ShieldCheck class="size-5 text-primary" /> Pendi Admin
				</span>
				<div class="flex items-center gap-1">
					<Button
						variant="ghost"
						size="icon-sm"
						aria-label="Search"
						onclick={() => (paletteOpen = true)}
					>
						<Search />
					</Button>
					<Button variant="ghost" size="icon-sm" aria-label="Sign out" onclick={signOut}>
						<LogOut />
					</Button>
				</div>
			</header>
			<nav
				class="flex gap-1 overflow-x-auto border-b bg-card px-2 py-1.5 sm:hidden"
				aria-label="Sections"
			>
				{#each NAV_ITEMS as item (item.href)}
					<a
						href={item.href}
						aria-current={isActive(item.href) ? 'page' : undefined}
						class="rounded-lg px-3 py-1.5 text-sm whitespace-nowrap {isActive(item.href)
							? 'bg-primary/10 font-medium text-primary'
							: 'text-muted-foreground'}">{item.label}</a
					>
				{/each}
			</nav>
			<main class="mx-auto w-full max-w-6xl flex-1 p-4 sm:p-6">
				{@render children()}
			</main>
		</div>
	</div>
{/if}
