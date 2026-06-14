<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import type { Pathname } from '$app/types';
	import type { Component } from 'svelte';
	import { Button } from '@pendi/ui/button';
	import {
		User,
		Guitar,
		CalendarClock,
		HeartPulse,
		Home,
		CalendarDays,
		Info,
		KeyRound,
		Palette,
		ShieldAlert,
		UtensilsCrossed,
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
		title: string;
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
		{
			href: '/settings/commitments',
			icon: CalendarClock,
			title: 'Commitments',
			desc: () => {
				const n = ctx.profile.commitments.length;
				return n
					? `${n} fixed ${n === 1 ? 'anchor' : 'anchors'} in your week.`
					: 'Work, school, classes, appointments.';
			}
		},
		{
			href: '/settings/amenities',
			icon: Home,
			title: 'Amenities',
			desc: () => {
				const n = ctx.profile.amenities.length;
				return n ? `${n} available.` : 'Gym, kitchen, park, home office…';
			}
		},
		{
			href: '/settings/goals',
			icon: Guitar,
			title: 'Hobbies',
			desc: () => {
				const n = ctx.profile.goals.length;
				return n
					? `${n} recurring ${n === 1 ? 'practice' : 'practices'}, placed by energy & preference.`
					: 'Recurring practices — cadence, length, preferred time.';
			}
		},
		{
			href: '/settings/appearance',
			icon: Palette,
			title: 'Appearance & accessibility',
			desc: 'Theme, accent, typeface, bionic reading.'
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
			// On-device only — filtered out below in hosted/self-hosted mode.
			href: '/settings/advanced',
			icon: KeyRound,
			title: 'Advanced',
			desc: 'Bring your own keys — your Anthropic key powers on-device chat.'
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
			title: 'Account',
			desc: 'Sign out, or permanently delete your account.'
		}
	];

	const text = (d: string | (() => string)) => (typeof d === 'function' ? d() : d);
	const visibleSections = $derived(
		sections.filter(
			(s) =>
				(s.href !== '/settings/health' || health.visible) &&
				// BYOK is on-device only — hosted/self-hosted keep keys on the server.
				(s.href !== '/settings/advanced' || runtime.mode() === 'on-device')
		)
	);

	async function logout() {
		await auth.logout();
		void goto(resolve('/'));
	}
</script>

<header class="mb-8 flex items-start justify-between">
	<div class="space-y-1">
		<h1 class="font-display text-3xl font-semibold tracking-tight">Settings</h1>
		<p class="text-muted-foreground">Signed in as {auth.user?.email}.</p>
	</div>
	<Button variant="ghost" size="sm" onclick={logout}>Log out</Button>
</header>

<div class="space-y-3">
	{#each visibleSections as s (s.href)}
		<button
			type="button"
			onclick={() => goto(resolve(s.href))}
			class="flex w-full items-center gap-4 rounded-xl border p-4 text-left transition-colors hover:bg-muted/50"
		>
			<span class="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted">
				<s.icon class="size-5" />
			</span>
			<div class="min-w-0 flex-1">
				<p class="font-medium">{s.title}</p>
				<p class="truncate text-sm text-muted-foreground">{text(s.desc)}</p>
			</div>
			<ChevronRight class="size-5 shrink-0 text-muted-foreground" />
		</button>
	{/each}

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
</div>
