<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { resolvePath } from '$lib/resolve.js';
	import type { Pathname } from '$app/types';
	import type { Component } from 'svelte';
	import { Button } from '@pendi/ui/button';
	import {
		User,
		HeartPulse,
		CalendarDays,
		Focus,
		Info,
		KeyRound,
		Palette,
		Bell,
		ShieldAlert,
		UtensilsCrossed,
		Library,
		ChevronRight
	} from '@lucide/svelte';
	import { auth } from '$lib/auth.svelte.js';
	import { api } from '$lib/api.js';
	import { runtime } from '$lib/runtime.js';
	import { health } from '$lib/health.svelte.js';
	import { getSettingsCtx } from '$lib/components/settings/context.js';

	const ctx = getSettingsCtx();

	const sections: {
		href: Pathname;
		icon: Component;
		title: string | (() => string);
		desc: string | (() => string);
	}[] = [
		{
			href: '/settings/profile',
			icon: User,
			title: 'Personal details',
			desc: 'Name, age, sleep & wake, cycle tuning.'
		},
		{
			href: '/settings/essentials',
			icon: UtensilsCrossed,
			title: 'Essentials',
			desc: () => {
				const e = ctx.profile.essentials ?? {};
				const bits = [
					e.skipBreakfast ? 'no breakfast' : e.breakfast && `breakfast ${e.breakfast}`,
					e.skipLunch ? 'no lunch' : e.lunch && `lunch ${e.lunch}`,
					e.skipDinner ? 'no dinner' : e.dinner && `dinner ${e.dinner}`
				].filter(Boolean);
				return bits.length
					? `${bits.join(' · ')}.`
					: 'Breakfast, lunch & dinner times Pendi plans around.';
			}
		},
		// Commitments, Amenities and Hobbies now live in the Goals view ("My world"
		// + Pursuits → Recurring practices) — they're app-specific, not profile.
		{
			href: '/settings/focus',
			icon: Focus,
			title: 'How you focus',
			desc: 'Starting, stopping, recharging, and the shape of your day.'
		},
		{
			href: '/settings/appearance',
			icon: Palette,
			title: 'Appearance & accessibility',
			desc: 'Theme, accent, typeface, bionic reading.'
		},
		{
			href: '/settings/notifications',
			icon: Bell,
			title: 'Notifications',
			desc: () =>
				runtime.mode() === 'on-device'
					? 'How Pendi nudges you on this device.'
					: 'What Pendi notifies you about, and on which devices.'
		},
		{
			href: '/settings/library',
			icon: Library,
			title: 'Library',
			desc: 'Emoji, stickers, gifs, Showcase media, and trees.'
		},
		{
			// Native mobile only — filtered out below when no health bridge.
			href: '/settings/health',
			icon: HeartPulse,
			title: 'Health',
			desc: () =>
				health.status === 'connected'
					? 'Connected · sleep, workouts & heart shape your energy.'
					: 'Use your sleep & activity to shape your day.'
		},
		{
			href: '/settings/advanced',
			icon: KeyRound,
			title: 'Advanced',
			desc: 'App lock and on-device keys.'
		},
		{
			href: '/settings/about',
			icon: Info,
			title: 'About & credits',
			desc: 'How Pendi plans, the science, and the data it stands on.'
		},
		{
			href: '/settings/account',
			icon: ShieldAlert,
			title: () => (runtime.mode() === 'on-device' ? 'This device' : 'Account'),
			desc: () =>
				runtime.mode() === 'on-device'
					? 'Log out, or erase everything on this device.'
					: 'Sign out, or permanently delete your account.'
		}
	];

	const text = (d: string | (() => string)) => (typeof d === 'function' ? d() : d);
	const visibleSections = $derived(
		sections.filter((s) => s.href !== '/settings/health' || health.visible)
	);

	async function logout() {
		// auth.logout() rejects on-device (no server session); its finally clears
		// local state, so navigate regardless — lands on /welcome.
		try {
			await auth.logout();
		} catch {
			/* already cleared in logout()'s finally */
		}
		void goto(resolve('/'));
	}
</script>

<header class="mb-8 flex items-start justify-between">
	<div class="space-y-1">
		<h1 class="font-display text-3xl font-semibold tracking-tight">Settings</h1>
		<p class="text-muted-foreground">
			{auth.user?.email ? `Signed in as ${auth.user.email}.` : 'Everything stays on this device.'}
		</p>
	</div>
	<Button variant="ghost" size="sm" onclick={logout}>Log out</Button>
</header>

<div class="space-y-3">
	{#each visibleSections as s (s.href)}
		<!-- eslint-disable svelte/no-navigation-without-resolve -- resolvePath wraps resolve(); the wide route union breaks resolve()'s tuple-union typing past 25 literals -->
		<button
			type="button"
			onclick={() => goto(resolvePath(s.href))}
			class="flex w-full items-center gap-4 rounded-xl border p-4 text-left transition-colors hover:bg-muted/50"
		>
			<span class="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted">
				<s.icon class="size-5" />
			</span>
			<div class="min-w-0 flex-1">
				<p class="font-medium">{text(s.title)}</p>
				<p class="line-clamp-2 text-sm leading-snug text-muted-foreground">{text(s.desc)}</p>
			</div>
			<ChevronRight class="size-5 shrink-0 text-muted-foreground" />
		</button>
		<!-- eslint-enable svelte/no-navigation-without-resolve -->
	{/each}

	<!-- Calendar subscription is a live server-hosted .ics feed, so it needs a
	     server. On-device (no server, no pollable URL) it's hidden — and calling
	     calendarIcsUrl() there throws, so this guard must wrap the href too. -->
	{#if runtime.mode() !== 'on-device'}
		<a
			href={api.calendarIcsUrl()}
			rel="external"
			class="flex w-full items-center gap-4 rounded-xl border p-4 text-left transition-colors hover:bg-muted/50"
		>
			<span class="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted">
				<CalendarDays class="size-5" />
			</span>
			<div class="min-w-0 flex-1">
				<p class="font-medium">Subscribe to your calendar</p>
				<p class="truncate text-sm text-muted-foreground">
					Your standing schedule as a live .ics feed.
				</p>
			</div>
			<ChevronRight class="size-5 shrink-0 text-muted-foreground" />
		</a>
	{/if}
</div>
