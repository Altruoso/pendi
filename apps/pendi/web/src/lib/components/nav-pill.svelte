<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { toast } from 'svelte-sonner';
	import { House, Settings, RefreshCw, LogOut } from '@lucide/svelte';
	import { cn } from '@pendi/ui';
	import * as Popover from '@pendi/ui/popover';
	import * as Avatar from '@pendi/ui/avatar';
	import * as Dialog from '@pendi/ui/dialog';
	import { Button } from '@pendi/ui/button';
	import { auth } from '$lib/auth.svelte';
	import { api } from '$lib/api';
	import { fetchAvatarUrl } from '$lib/avatar';

	let menuOpen = $state(false);
	let confirmOpen = $state(false);
	let busy = $state(false);
	let avatarUrl = $state<string | null>(null);

	const onSettings = $derived(page.url.pathname.startsWith('/settings'));
	const onToday = $derived(page.url.pathname === '/');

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
	<a
		href="/"
		aria-label="Today"
		aria-current={onToday ? 'page' : undefined}
		class={cn(
			'flex min-h-11 items-center gap-2 rounded-full px-4 text-sm font-medium transition-colors',
			onToday ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted'
		)}
	>
		<House class="size-4" />
		<span>Today</span>
	</a>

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
		<Popover.Content side="top" align="end" class="w-64 p-1.5">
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
