<script lang="ts">
	// The desktop/tablet sidebar nav — shown by AppShell when the active dashboard
	// is a wide type (web only). Same three destinations as the bottom NavPill
	// (Today · Chat · Life) plus Settings; NavPill stays the source of truth for
	// the rich account sheet + the native UITabBar.
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import type { Pathname } from '$app/types';
	import type { Component } from 'svelte';
	import { House, MessageCircle, Goal, Settings } from '@lucide/svelte';
	import { cn } from '@pendi/ui';

	const tabs: { href: Pathname; label: string; icon: Component; exact: boolean }[] = [
		{ href: '/', label: 'Today', icon: House, exact: true },
		{ href: '/chat', label: 'Chat', icon: MessageCircle, exact: false },
		{ href: '/goals', label: 'Life', icon: Goal, exact: false }
	];
	const isActive = (t: (typeof tabs)[number]) =>
		t.exact ? page.url.pathname === t.href : page.url.pathname.startsWith(t.href);
	const linkClass = (active: boolean) =>
		cn(
			'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
			active
				? 'bg-primary/10 text-primary'
				: 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
		);
</script>

<aside
	class="bg-card/40 sticky top-0 flex h-svh w-56 shrink-0 flex-col border-r px-3 py-5"
	style="view-transition-name: app-nav"
>
	<a href={resolve('/')} class="mb-6 px-2 font-display text-xl font-semibold tracking-tight"
		>Pendi</a
	>
	<nav class="flex flex-col gap-1">
		{#each tabs as t (t.href)}
			{@const Icon = t.icon}
			<a href={resolve(t.href)} class={linkClass(isActive(t))}>
				<Icon class="size-4" />
				{t.label}
			</a>
		{/each}
	</nav>
	<a
		href={resolve('/settings')}
		class={cn('mt-auto', linkClass(page.url.pathname.startsWith('/settings')))}
	>
		<Settings class="size-4" /> Settings
	</a>
</aside>
