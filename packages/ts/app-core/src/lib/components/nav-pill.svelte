<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { toast } from 'svelte-sonner';
	import {
		House,
		Settings,
		RefreshCw,
		LogOut,
		MessageCircle,
		Users,
		Newspaper
	} from '@lucide/svelte';
	import { cn } from '@pendi/ui';
	import * as Popover from '@pendi/ui/popover';
	import * as Avatar from '@pendi/ui/avatar';
	import * as Dialog from '@pendi/ui/dialog';
	import { Button } from '@pendi/ui/button';
	import { auth } from '$lib/auth.svelte.js';
	import { api } from '$lib/api.js';
	import { fetchAvatarUrl } from '$lib/avatar.js';
	import RemindersBell from './reminders-bell.svelte';

	let menuOpen = $state(false);
	let confirmOpen = $state(false);
	let busy = $state(false);
	let avatarUrl = $state<string | null>(null);

	const onSettings = $derived(page.url.pathname.startsWith('/settings'));

	// The active tab keeps its label; the rest collapse to icons (fits phones).
	const tabs = [
		{ href: '/', label: 'Today', icon: House, exact: true },
		{ href: '/chat', label: 'Chat', icon: MessageCircle, exact: false },
		{ href: '/circle', label: 'Circle', icon: Users, exact: false },
		{ href: '/reader', label: 'Reader', icon: Newspaper, exact: false }
	];
	const isActive = (t: (typeof tabs)[number]) =>
		t.exact ? page.url.pathname === t.href : page.url.pathname.startsWith(t.href);

	const initials = $derived(
		(auth.user?.name ?? '')
			.trim()
			.split(/\s+/)
			.map((s) => s[0])
			.filter(Boolean)
			.slice(0, 2)
			.join('')
			.toUpperCase() || '🙂'
	);

	async function loadAvatar() {
		try {
			avatarUrl = await fetchAvatarUrl();
		} catch {
			avatarUrl = null;
		}
	}
	onMount(loadAvatar);
	// Refresh the photo each time the menu opens, so a new upload shows up here too.
	$effect(() => {
		if (menuOpen) void loadAvatar();
	});

	function openSettings() {
		menuOpen = false;
		void goto('/settings');
	}
	function openRecreate() {
		menuOpen = false;
		confirmOpen = true;
	}
	async function logout() {
		menuOpen = false;
		await auth.logout();
		void goto('/');
	}

	async function recreate() {
		busy = true;
		try {
			await api.recreateSchedule();
			confirmOpen = false;
			toast.success('Schedule recreated from your profile.');
			// Reload onto Today so the fresh schedule is shown immediately.
			window.location.href = '/';
		} catch {
			toast.error("Couldn't recreate your schedule.");
		} finally {
			busy = false;
		}
	}
</script>

<nav
	aria-label="Primary"
	class="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-1/2 z-50 flex -translate-x-1/2 items-center gap-1 rounded-full border bg-card/90 p-1 shadow-lg backdrop-blur"
>
	{#each tabs as t (t.href)}
		{@const active = isActive(t)}
		{@const Icon = t.icon}
		<a
			href={t.href}
			aria-label={t.label}
			title={t.label}
			aria-current={active ? 'page' : undefined}
			class={cn(
				'flex min-h-11 items-center gap-2 rounded-full text-sm font-medium transition-colors',
				active ? 'bg-primary/10 px-4 text-primary' : 'px-3 text-muted-foreground hover:bg-muted'
			)}
		>
			<Icon class="size-4" />
			{#if active}<span>{t.label}</span>{/if}
		</a>
	{/each}

	<RemindersBell />

	<Popover.Root bind:open={menuOpen}>
		<Popover.Trigger
			aria-label="Account menu"
			class={cn(
				'flex min-h-11 items-center justify-center rounded-full px-1.5 transition-colors',
				onSettings || menuOpen ? 'bg-primary/10' : 'hover:bg-muted'
			)}
		>
			<Avatar.Root class="size-8">
				{#if avatarUrl}
					<Avatar.Image src={avatarUrl} alt="Your profile photo" />
				{/if}
				<Avatar.Fallback class="text-xs font-medium">{initials}</Avatar.Fallback>
			</Avatar.Root>
		</Popover.Trigger>
		<Popover.Content side="top" align="end" collisionPadding={12} class="w-64 max-w-[calc(100vw-1.5rem)] p-1.5">
			<div class="flex items-center gap-3 px-2 py-1.5">
				<Avatar.Root class="size-9">
					{#if avatarUrl}
						<Avatar.Image src={avatarUrl} alt="Your profile photo" />
					{/if}
					<Avatar.Fallback class="text-xs font-medium">{initials}</Avatar.Fallback>
				</Avatar.Root>
				<div class="min-w-0">
					<p class="truncate text-sm font-medium">{auth.user?.name || 'Your account'}</p>
					<p class="truncate text-xs text-muted-foreground">{auth.user?.email}</p>
				</div>
			</div>

			<div class="my-1 border-t"></div>

			<button
				type="button"
				onclick={openSettings}
				class="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm transition-colors hover:bg-muted"
			>
				<Settings class="size-4 text-muted-foreground" /> Settings
			</button>
			<button
				type="button"
				onclick={openRecreate}
				class="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm transition-colors hover:bg-muted"
			>
				<RefreshCw class="size-4 text-muted-foreground" /> Recreate schedule
			</button>

			<div class="my-1 border-t"></div>

			<button
				type="button"
				onclick={logout}
				class="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm text-destructive transition-colors hover:bg-muted"
			>
				<LogOut class="size-4" /> Log out
			</button>
		</Popover.Content>
	</Popover.Root>
</nav>

<Dialog.Root bind:open={confirmOpen}>
	<Dialog.Content class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>Recreate schedule?</Dialog.Title>
			<Dialog.Description>
				This rebuilds your standing schedule from your current commitments, goals and amenities. It
				clears upcoming day-by-day changes and any custom edits — past days are untouched. There's
				no undo.
			</Dialog.Description>
		</Dialog.Header>
		<div class="flex justify-end gap-2">
			<Button type="button" variant="ghost" disabled={busy} onclick={() => (confirmOpen = false)}>
				Cancel
			</Button>
			<Button type="button" disabled={busy} onclick={recreate}>
				{#if busy}
					<RefreshCw class="size-4 animate-spin" />
				{:else}
					<RefreshCw class="size-4" />
				{/if}
				{busy ? 'Recreating…' : 'Recreate'}
			</Button>
		</div>
	</Dialog.Content>
</Dialog.Root>
