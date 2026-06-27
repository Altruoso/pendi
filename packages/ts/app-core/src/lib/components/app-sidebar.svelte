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
	import { auth } from '$lib/auth.svelte.js';
	import { runtime } from '$lib/runtime.js';
	import { conversations } from '$lib/conversations.svelte.js';

	const tabs: { href: Pathname; label: string; icon: Component; exact: boolean }[] = [
		{ href: '/', label: 'Today', icon: House, exact: true },
		{ href: '/chat', label: 'Chat', icon: MessageCircle, exact: false },
		{ href: '/goals', label: 'Life', icon: Goal, exact: false }
	];
	const isActive = (t: (typeof tabs)[number]) =>
		t.exact ? page.url.pathname === t.href : page.url.pathname.startsWith(t.href);

	// Unread-chat badge on the Chat row — the same count the bottom NavPill shows
	// (conversations with unread messages). NavPill doesn't mount in this layout,
	// so the sidebar owns starting the conversation store on login here too; it's
	// idempotent and self-refreshes over the app-wide SSE channel (no polling).
	const chatUnread = $derived(conversations.summaries.filter((s) => s.unread > 0).length);
	$effect(() => {
		if (!auth.isLoggedIn) return;
		const mode = runtime.mode();
		if (mode !== 'hosted' && mode !== 'self-hosted') return;
		conversations.start();
		void conversations.refreshSummaries();
	});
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
				{#if t.href === '/chat' && chatUnread}
					<span
						class="ml-auto flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[10px] font-semibold text-primary-foreground"
					>
						{chatUnread > 99 ? '99+' : chatUnread}
					</span>
				{/if}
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
