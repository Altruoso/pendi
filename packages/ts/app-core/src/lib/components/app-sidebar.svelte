<script lang="ts">
	// The desktop/tablet sidebar nav — shown by AppShell when the active dashboard
	// is a wide type (web only). Same three destinations as the bottom NavPill
	// (Today · Life · Social). The footer is a nav-user button (avatar + name +
	// email) that opens the SAME AccountMenu the bottom NavPill uses on mobile, so
	// Settings / To-dos / Reader / Log out stay at permanent parity across chromes
	// instead of the desktop sidebar carrying a lone Settings link.
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { resolvePath } from '$lib/resolve.js';
	import type { Pathname } from '$app/types';
	import type { Component } from 'svelte';
	import { ChevronsUpDown, House, Plus, Sprout, Users } from '@lucide/svelte';
	import { cn } from '@pendi/ui';
	import * as Avatar from '@pendi/ui/avatar';
	import { auth } from '$lib/auth.svelte.js';
	import { initialsFromName } from '$lib/avatar.js';
	import { runtime } from '$lib/runtime.js';
	import { conversations } from '$lib/conversations.svelte.js';
	import AccountMenu from './account-menu.svelte';
	import QuickCapture from './quick-capture.svelte';

	const tabs: { href: Pathname; label: string; icon: Component; exact: boolean }[] = [
		{ href: '/', label: 'Today', icon: House, exact: true },
		{ href: '/life', label: 'Life', icon: Sprout, exact: false },
		{ href: '/social', label: 'Social', icon: Users, exact: false }
	];
	const isActive = (t: (typeof tabs)[number]) =>
		t.exact ? page.url.pathname === t.href : page.url.pathname.startsWith(t.href);

	// The account menu's open state + the values its trigger needs. The rich menu
	// (Settings, To-dos, Reader, Recreate, Log out) lives in AccountMenu — shared
	// with the bottom NavPill — so this footer can never drift from mobile.
	let accountOpen = $state(false);
	// Quick capture, the same sheet the bottom pill's "+" opens. NavPill doesn't
	// mount in this layout, so without this the whole sidebar chrome (desktop web
	// and native desktop alike) has no quick-add door.
	let quickOpen = $state(false);
	let accountAvatarUrl = $state<string | null>(null);
	let accountReminders = $state(0);
	const initials = $derived(initialsFromName(auth.user?.name));
	// Settings lives inside the account menu now; light up the nav-user while the
	// menu is open OR the user is on a settings route, mirroring the pill avatar.
	const onSettings = $derived(page.url.pathname.startsWith('/settings'));

	// Unread-chat badge on the Social row — the same count the bottom NavPill shows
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
	<!-- Quick capture sits above the destinations, not among them: it opens a
	     sheet rather than going anywhere, so it never carries a selected state. -->
	<button
		type="button"
		onclick={() => (quickOpen = true)}
		class="mb-3 flex items-center gap-3 rounded-lg border border-dashed px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:border-solid hover:bg-muted/60 hover:text-foreground"
	>
		<Plus class="size-4" />
		Quick add
	</button>

	<nav class="flex flex-col gap-1">
		{#each tabs as t (t.href)}
			{@const Icon = t.icon}
			<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- resolvePath wraps resolve(); the wide route union breaks resolve()'s tuple-union typing past 25 literals -->
			<a href={resolvePath(t.href)} class={linkClass(isActive(t))}>
				<Icon class="size-4" />
				{t.label}
				{#if t.href === '/social' && chatUnread}
					<span
						class="ml-auto flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[10px] font-semibold text-primary-foreground"
					>
						{chatUnread > 99 ? '99+' : chatUnread}
					</span>
				{/if}
			</a>
		{/each}
	</nav>

	<!-- Footer nav-user: avatar + name + email, opening the shared account menu. -->
	<button
		type="button"
		aria-label="Account menu"
		aria-haspopup="dialog"
		onclick={() => (accountOpen = true)}
		class={cn(
			'mt-auto flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left transition-colors',
			onSettings || accountOpen ? 'bg-primary/10' : 'hover:bg-muted/60'
		)}
	>
		<div class="relative shrink-0">
			<Avatar.Root class="size-8">
				{#if accountAvatarUrl}
					<Avatar.Image src={accountAvatarUrl} alt="Your profile photo" />
				{/if}
				<Avatar.Fallback class="text-xs font-medium">{initials}</Avatar.Fallback>
			</Avatar.Root>
			{#if accountReminders}
				<span
					class="absolute -top-0.5 -right-0.5 flex size-4 items-center justify-center rounded-full bg-primary text-[10px] font-semibold text-primary-foreground"
				>
					{accountReminders > 9 ? '9+' : accountReminders}
				</span>
			{/if}
		</div>
		<div class="grid min-w-0 flex-1 leading-tight">
			<span class="truncate text-sm font-medium">{auth.user?.name || 'Your account'}</span>
			{#if auth.user?.email}
				<span class="truncate text-xs text-muted-foreground">{auth.user.email}</span>
			{/if}
		</div>
		<ChevronsUpDown class="size-4 shrink-0 text-muted-foreground" />
	</button>
</aside>

<AccountMenu
	bind:open={accountOpen}
	bind:avatarUrl={accountAvatarUrl}
	bind:reminderCount={accountReminders}
/>

<QuickCapture bind:open={quickOpen} />
