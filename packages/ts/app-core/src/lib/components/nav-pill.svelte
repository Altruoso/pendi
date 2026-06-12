<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { toast } from 'svelte-sonner';
	import {
		Activity,
		AlarmClock,
		ChevronRight,
		Goal,
		HeartPulse,
		House,
		Moon,
		Settings,
		Sparkles,
		Sunrise,
		RefreshCw,
		LogOut,
		MessageCircle,
		Users,
		Newspaper
	} from '@lucide/svelte';
	import type { HealthInsight, OnboardingProfile } from '@pendi/types';
	import { cn } from '@pendi/ui';
	import * as Popover from '@pendi/ui/popover';
	import * as Avatar from '@pendi/ui/avatar';
	import * as Dialog from '@pendi/ui/dialog';
	import { Button } from '@pendi/ui/button';
	import { auth } from '$lib/auth.svelte.js';
	import { api } from '$lib/api.js';
	import { fetchAvatarUrl } from '$lib/avatar.js';
	import { health } from '$lib/health.svelte.js';
	import { loadProfile } from '$lib/profile.js';
	import RemindersBell from './reminders-bell.svelte';

	let menuOpen = $state(false);
	let confirmOpen = $state(false);
	let busy = $state(false);
	let avatarUrl = $state<string | null>(null);

	const onSettings = $derived(page.url.pathname.startsWith('/settings'));

	// The active tab keeps its label; the rest collapse to icons (fits phones).
	const tabs = [
		{ href: '/', label: 'Today', icon: House, exact: true },
		{ href: '/goals', label: 'Goals', icon: Goal, exact: false },
		{ href: '/chat', label: 'Chat', icon: MessageCircle, exact: false },
		{ href: '/circle', label: 'Circle', icon: Users, exact: false },
		{ href: '/reader', label: 'Reader', icon: Newspaper, exact: false }
	];
	// The user sits at the center of the pill — avatar in the middle, not
	// tucked at the side. Their own day, goals and companion to its left;
	// the world arriving (circle, reader, the bell) to its right.
	const leftTabs = tabs.slice(0, 3);
	const rightTabs = tabs.slice(3);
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

	// ── Health insights (native mobile only — health.visible gates it) ──────
	let insightProfile = $state<OnboardingProfile | null>(null);
	let insights = $state<HealthInsight[]>([]);
	const insightIcons = {
		moon: Moon,
		sunrise: Sunrise,
		activity: Activity,
		heart: HeartPulse,
		sparkles: Sparkles,
		alarm: AlarmClock
	} as const;

	// Recompute on every open: the rules are time-gated (morning slow-start,
	// evening wind-down), so a stale list from hours ago would mislead.
	$effect(() => {
		if (!menuOpen || health.status !== 'connected') return;
		void (async () => {
			void health.refresh(); // throttled inside the store
			try {
				insightProfile ??= await loadProfile();
			} catch {
				/* offline — debt line still renders from the cached snapshot */
			}
			insights = insightProfile ? health.insightsFor(insightProfile) : [];
		})();
	});

	let connectingHealth = $state(false);
	async function connectHealth() {
		connectingHealth = true;
		try {
			const ok = await health.connect();
			if (ok) toast.success('Health connected — your days will tune to your sleep.');
		} finally {
			connectingHealth = false;
		}
	}
	function openHealthSettings() {
		menuOpen = false;
		void goto('/settings/health');
	}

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

{#snippet tabLink(t: (typeof tabs)[number])}
	{@const active = isActive(t)}
	{@const Icon = t.icon}
	<a
		href={t.href}
		aria-label={t.label}
		title={t.label}
		aria-current={active ? 'page' : undefined}
		class={cn(
			'flex min-h-11 items-center gap-2 rounded-full text-sm font-medium transition-colors',
			active
				? 'bg-primary/10 px-3 text-primary min-[390px]:px-4'
				: 'px-2.5 text-muted-foreground hover:bg-muted min-[390px]:px-3'
		)}
	>
		<Icon class="size-4" />
		<!-- Five tabs + bell + avatar: the label hides on very narrow phones;
		     aria-label/title above keep the name available. -->
		{#if active}<span class="max-[389px]:hidden">{t.label}</span>{/if}
	</a>
{/snippet}

<nav
	aria-label="Primary"
	class="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-1/2 z-50 flex -translate-x-1/2 items-center gap-1 rounded-full border bg-card/90 p-1 shadow-lg backdrop-blur"
>
	{#each leftTabs as t (t.href)}
		{@render tabLink(t)}
	{/each}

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
		<Popover.Content
			side="top"
			align="center"
			collisionPadding={12}
			class="w-64 max-w-[calc(100vw-1.5rem)] p-1.5"
		>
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

			{#if health.visible}
				{#if health.status === 'available'}
					<!-- One warm invitation; declining leaves no trace. -->
					<button
						type="button"
						onclick={connectHealth}
						disabled={connectingHealth}
						class="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm transition-colors hover:bg-muted"
					>
						<HeartPulse class="size-4 shrink-0 text-muted-foreground" />
						<span class="min-w-0">
							{connectingHealth ? 'Connecting…' : 'Connect health data'}
							<span class="block text-xs text-muted-foreground">
								Shape days around your sleep
							</span>
						</span>
					</button>
					<div class="my-1 border-t"></div>
				{:else if health.status === 'setup-required'}
					<button
						type="button"
						onclick={openHealthSettings}
						class="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm transition-colors hover:bg-muted"
					>
						<HeartPulse class="size-4 shrink-0 text-muted-foreground" />
						<span class="min-w-0">
							Set up health data
							<span class="block text-xs text-muted-foreground">
								Health Connect needs a quick step
							</span>
						</span>
					</button>
					<div class="my-1 border-t"></div>
				{:else if health.status === 'connected' && insights.length}
					<!-- Sleep debt + up to two time-aware nudges, computed on-device. -->
					<div class="space-y-1.5 px-2 py-1.5">
						{#each insights as insight, i (insight.id)}
							{@const Icon = insightIcons[insight.icon]}
							{#if i === 0}
								<div class="flex items-start gap-2.5 text-sm">
									<Icon class="mt-0.5 size-4 shrink-0" style="color: var(--kind-rest)" />
									<div class="min-w-0">
										<p class="font-medium">{insight.title}</p>
										<p class="text-xs leading-snug text-muted-foreground">{insight.body}</p>
									</div>
								</div>
							{:else}
								<div class="flex items-start gap-2.5 text-xs text-muted-foreground">
									<Icon class="mt-0.5 size-3.5 shrink-0" />
									<p class="min-w-0 leading-snug">{insight.body}</p>
								</div>
							{/if}
						{/each}
					</div>
					<button
						type="button"
						onclick={openHealthSettings}
						class="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-muted"
					>
						Health details <ChevronRight class="size-3.5" />
					</button>
					<div class="my-1 border-t"></div>
				{/if}
			{/if}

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

	{#each rightTabs as t (t.href)}
		{@render tabLink(t)}
	{/each}

	<RemindersBell />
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
