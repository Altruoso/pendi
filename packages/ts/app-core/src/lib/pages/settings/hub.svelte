<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { resolvePath } from '$lib/resolve.js';
	import type { Pathname } from '$app/types';
	import type { Component } from 'svelte';
	import { Button } from '@pendi/ui/button';
	import {
		User,
		HeartPulse,
		Info,
		KeyRound,
		Palette,
		Bell,
		ShieldAlert,
		Library,
		CreditCard,
		ChevronRight,
		MessagesSquare,
		Sunrise
	} from '@lucide/svelte';
	import { api } from '$lib/api.js';
	import { auth } from '$lib/auth.svelte.js';
	import { runtime } from '$lib/runtime.js';
	import CalendarFeedRow from '$lib/components/settings/calendar-feed-row.svelte';
	import { health } from '$lib/health.svelte.js';
	import { notifications } from '$lib/notifications.svelte.js';
	import { prefs, THEME_LABELS } from '$lib/prefs.svelte.js';
	import { subscription } from '$lib/subscription.svelte.js';

	const onDevice = runtime.mode() === 'on-device';
	const serverBacked = runtime.mode() === 'hosted' || runtime.mode() === 'self-hosted';
	const isNative = !!runtime.notifications();

	// How many chat apps are connected, for the row's trailing hint. Zero and
	// "couldn't ask" both read as no hint at all — the page itself is the honest
	// place for either answer.
	let integrationCount = $state(0);

	onMount(() => {
		// Web push state lives in the service worker — a local read (no fetch),
		// so the Notifications row can say On/Off honestly on first paint.
		if (serverBacked && !isNative) void notifications.refreshWebState().catch(() => {});
		if (serverBacked) {
			void api
				.listIntegrations()
				.then((rows) => (integrationCount = rows.length))
				.catch(() => {});
		}
	});

	const sections: {
		href: Pathname;
		/** Optional query suffix appended at navigation (e.g. a sub-tab deep link). */
		search?: string;
		icon: Component;
		title: string | (() => string);
		/** Optional trailing status hint (e.g. Health → "Connected"). */
		value?: () => string | undefined;
	}[] = [
		{
			href: '/settings/profile',
			icon: User,
			title: 'Personal details'
		},
		{
			// The day-shaping "you" now lives in Life > You: About you (wake/sleep/
			// social battery/bio), How you focus, Essentials, and Pendi's read on
			// you. Commitments, Amenities and Hobbies live there too. Settings keeps
			// only the identity the user alone defines (above) — this row signposts
			// the way for anyone who comes looking here.
			href: '/life',
			search: '?tab=you',
			icon: Sunrise,
			title: 'About your days',
			value: () => 'In Life › You'
		},
		{
			href: '/settings/appearance',
			icon: Palette,
			// Short label so the row keeps one line beside its theme value on a
			// phone; the page it opens still titles itself in full.
			title: 'Appearance',
			value: () => THEME_LABELS[prefs.current.theme]
		},
		{
			href: '/settings/notifications',
			icon: Bell,
			title: 'Notifications',
			value: () => {
				// Push is a server-backed thing; on-device/BYOK the page only holds
				// local nudge preferences, so no On/Off badge there.
				if (!serverBacked) return undefined;
				const on = isNative ? notifications.nativeEnabled : notifications.webEnabled;
				return on ? 'On' : 'Off';
			}
		},
		{
			href: '/settings/library',
			icon: Library,
			title: 'Library'
		},
		{
			// Connected-mode only — a chat bot exists so something OUTSIDE your
			// device can act for you, which a standalone profile has nothing to be
			// (docs/BOT.md). Filtered out below alongside Subscription.
			href: '/settings/integrations',
			icon: MessagesSquare,
			title: 'Integrations',
			value: () => (integrationCount > 0 ? `${integrationCount} connected` : undefined)
		},
		{
			// Native mobile only — filtered out below when no health bridge.
			href: '/settings/health',
			icon: HeartPulse,
			title: 'Health',
			value: () => (health.status === 'connected' ? 'Connected' : undefined)
		},
		{
			href: '/settings/advanced',
			icon: KeyRound,
			title: 'Advanced'
		},
		{
			// Hosted only — standalone (on-device / BYOK) has nothing to bill, so
			// it's filtered out below.
			href: '/settings/subscription',
			icon: CreditCard,
			title: 'Subscription',
			value: () => {
				if (!subscription.loaded) return undefined;
				if (subscription.status === 'grace' || subscription.hasBillingWarning)
					return 'Payment issue';
				if (subscription.status === 'canceled' || subscription.cancelAtPeriodEnd)
					return 'Ends soon';
				if (!subscription.aiEntitled) return 'Free';
				return subscription.tier === 'trial' ? 'Free trial' : 'Pendi AI';
			}
		},
		{
			href: '/settings/about',
			icon: Info,
			title: 'About & credits'
		},
		{
			href: '/settings/account',
			icon: ShieldAlert,
			title: () => (runtime.mode() === 'on-device' ? 'This device' : 'Account'),
			value: () => auth.user?.email ?? undefined
		}
	];

	const text = (d: string | (() => string)) => (typeof d === 'function' ? d() : d);
	// Standalone (on-device / BYOK) has no server to bill through, so the paywall
	// and its Subscription surface don't apply.
	const local = $derived(runtime.mode() === 'on-device' || runtime.mode() === 'byok');
	const visibleSections = $derived(
		sections
			.filter((s) => s.href !== '/settings/health' || health.visible)
			.filter((s) => s.href !== '/settings/subscription' || !local)
			.filter((s) => s.href !== '/settings/integrations' || !local)
	);

	async function logout() {
		// auth.logout() rejects on-device (no server session); its finally clears
		// local state, so navigate regardless — lands on /welcome. On-device this
		// parks the local profile (resumable from /welcome), it deletes nothing —
		// hence the "Switch profile" label.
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
	<Button variant="ghost" size="sm" onclick={logout}>
		{onDevice ? 'Switch profile' : 'Log out'}
	</Button>
</header>

<!-- One grouped card of single-line rows — the destination pages explain
     themselves, so no per-row description text. -->
<div class="divide-y overflow-hidden rounded-xl border">
	{#each visibleSections as s (s.href)}
		<!-- eslint-disable svelte/no-navigation-without-resolve -- resolvePath wraps resolve(); the wide route union breaks resolve()'s tuple-union typing past 25 literals -->
		<button
			type="button"
			onclick={() => goto(resolvePath(s.href) + (s.search ?? ''))}
			class="flex w-full items-center gap-3.5 p-3.5 text-left transition-colors hover:bg-muted/50"
		>
			<span class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
				<s.icon class="size-[18px]" />
			</span>
			<!-- The title is the row's name and is never hidden: it wraps to a second
			     line on a narrow phone rather than truncating away its own end. The
			     trailing value is the supplementary half, so it's the one that gives
			     way — capped and truncated, which the Account row's email needs. -->
			<p class="min-w-0 flex-1 font-medium text-pretty">{text(s.title)}</p>
			{#if s.value?.()}
				<span class="max-w-[40%] truncate text-right text-sm text-muted-foreground"
					>{s.value()}</span
				>
			{/if}
			<ChevronRight class="size-5 shrink-0 text-muted-foreground" />
		</button>
		<!-- eslint-enable svelte/no-navigation-without-resolve -->
	{/each}

	<!-- Calendar subscription is a live server-hosted .ics feed, so it needs a
	     server. On-device (no server, no pollable URL) it's hidden — and the
	     feed calls throw there, so this guard must wrap the row entirely. -->
	{#if runtime.mode() !== 'on-device'}
		<CalendarFeedRow />
	{/if}
</div>
