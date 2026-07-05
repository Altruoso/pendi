<script lang="ts">
	import './layout.css';
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { Toaster } from '@pendi/ui/sonner';
	import { Button } from '@pendi/ui/button';
	import {
		LayoutDashboard,
		Users,
		Boxes,
		Rss,
		Database,
		ScrollText,
		Flag,
		Cpu,
		CreditCard,
		Settings,
		LogOut,
		ShieldCheck
	} from '@lucide/svelte';
	import { auth } from '$lib/auth.svelte';

	let { children } = $props();

	onMount(() => {
		void auth.restore();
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

	const nav = [
		{ href: '/', label: 'Overview', icon: LayoutDashboard },
		{ href: '/users', label: 'Users', icon: Users },
		{ href: '/moderation', label: 'Moderation', icon: Flag },
		{ href: '/circles', label: 'Circles', icon: Boxes },
		{ href: '/feeds', label: 'Feeds', icon: Rss },
		{ href: '/data', label: 'Data', icon: Database },
		{ href: '/audit', label: 'Audit log', icon: ScrollText },
		{ href: '/model-hub', label: 'Model hub', icon: Cpu },
		{ href: '/billing', label: 'Billing', icon: CreditCard },
		{ href: '/settings', label: 'Settings', icon: Settings }
	];

	function isActive(href: string): boolean {
		const p = page.url.pathname;
		return href === '/' ? p === '/' : p === href || p.startsWith(href + '/');
	}

	async function signOut() {
		await auth.logout();
		await goto('/login');
	}
</script>

<Toaster position="bottom-right" />

{#if authPage}
	{@render children()}
{:else if !auth.loaded || !auth.isLoggedIn}
	<div class="flex min-h-screen items-center justify-center text-sm text-muted-foreground">
		Loading…
	</div>
{:else}
	<div class="flex min-h-screen bg-background">
		<aside class="sticky top-0 hidden h-screen w-56 shrink-0 flex-col border-r bg-card sm:flex">
			<div class="flex items-center gap-2 px-4 py-4">
				<ShieldCheck class="size-5 text-primary" />
				<span class="font-semibold">Pendi Admin</span>
			</div>
			<nav class="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2">
				{#each nav as item (item.href)}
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
				<Button variant="ghost" size="icon-sm" aria-label="Sign out" onclick={signOut}>
					<LogOut />
				</Button>
			</header>
			<nav class="flex gap-1 overflow-x-auto border-b bg-card px-2 py-1.5 sm:hidden">
				{#each nav as item (item.href)}
					<a
						href={item.href}
						class="rounded-lg px-3 py-1.5 text-sm whitespace-nowrap {isActive(item.href)
							? 'bg-primary/10 text-primary'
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
