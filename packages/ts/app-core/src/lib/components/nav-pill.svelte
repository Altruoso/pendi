<script lang="ts">
	import { onMount, onDestroy, untrack } from 'svelte';
	import type { Component } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import type { Pathname } from '$app/types';
	import { toast } from 'svelte-sonner';
	import {
		Activity,
		AlarmClock,
		ChevronRight,
		Goal,
		HeartPulse,
		House,
		ListChecks,
		Moon,
		Settings,
		Sparkles,
		Sunrise,
		RefreshCw,
		LogOut,
		MessageCircle,
		Newspaper
	} from '@lucide/svelte';
	import type { HealthInsight, OnboardingProfile } from '@pendi/types';
	import { cn } from '@pendi/ui';
	import * as Avatar from '@pendi/ui/avatar';
	import { Button } from '@pendi/ui/button';
	import { auth } from '$lib/auth.svelte.js';
	import { api } from '$lib/api.js';
	import { fetchAvatarUrl, fetchAvatarDataUrl } from '$lib/avatar.js';
	import { avatarSignal } from '$lib/avatar-signal.svelte.js';
	import { health } from '$lib/health.svelte.js';
	import { conversations } from '$lib/conversations.svelte.js';
	import { loadProfile } from '$lib/profile.js';
	import { prefs } from '$lib/prefs.svelte.js';
	import { runtime } from '$lib/runtime.js';
	import type { NativeNavItem, NativeNavAccessory, NativeSheetRow } from '$lib/native-nav.js';
	import ContextSheet from './context-sheet.svelte';

	let menuOpen = $state(false);
	let confirmOpen = $state(false);
	let busy = $state(false);
	let avatarUrl = $state<string | null>(null);
	// Whether the user has a saved profile yet. "Recreate schedule" rebuilds the
	// standing schedule FROM that profile, so before onboarding creates one there
	// is nothing to rebuild — offering it just yields "Couldn't recreate your
	// schedule." We gate the row on this (starts false so a destructive action is
	// never offered until we've confirmed a profile exists).
	let hasProfile = $state(false);

	const onSettings = $derived(page.url.pathname.startsWith('/settings'));

	// The active tab keeps its label; the rest collapse to icons (fits phones).
	// `id` is the stable key the native Liquid Glass bar reports on tap; `sf`
	// is its SF Symbol (iOS/macOS render the real symbol, not the Lucide glyph).
	const tabs: {
		id: string;
		href: Pathname;
		label: string;
		icon: Component;
		sf: string;
		exact: boolean;
	}[] = [
		{ id: 'today', href: '/', label: 'Today', icon: House, sf: 'house.fill', exact: true },
		{
			id: 'chat',
			href: '/chat',
			label: 'Chat',
			icon: MessageCircle,
			sf: 'bubble.left.fill',
			exact: false
		},
		{ id: 'goals', href: '/goals', label: 'Life', icon: Goal, sf: 'target', exact: false }
	];
	// Three tabs (Today · Chat · Life) followed by the avatar at the trailing
	// end — matching iOS, where the account button is a separate accessory after
	// the bar. Reader and Reminders live in the account menu (the avatar sheet),
	// keeping the bar to the three the user reaches for most.
	const isActive = (t: (typeof tabs)[number]) =>
		t.exact ? page.url.pathname === t.href : page.url.pathname.startsWith(t.href);
	// The lit tab id, or null on routes with no tab of their own (e.g. settings).
	const activeId = $derived(tabs.find(isActive)?.id ?? null);
	// What the native bar highlights: the active tab; empty on Settings (a real
	// page with no tab, so nothing is lit); otherwise the first tab. Defaulting
	// to the first tab keeps Home lit on open even before the route resolves,
	// while Settings still clears the selection.
	const navSelectedId = $derived(activeId ?? (onSettings ? '' : tabs[0].id));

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

	// Whether a profile exists drives the "Recreate schedule" row's visibility.
	// A network/error blip leaves the previous answer untouched rather than
	// hiding a valid action.
	async function refreshProfilePresence() {
		try {
			hasProfile = !!(await loadProfile());
		} catch {
			// Keep the last-known answer on a transient failure.
		}
	}
	onMount(refreshProfilePresence);
	// Re-check when the menu opens so a freshly-completed onboarding reveals it.
	$effect(() => {
		if (menuOpen) void refreshProfilePresence();
	});

	// ── Native Liquid Glass bottom nav (iOS / macOS) ────────────────────────
	// On Apple the native shell provides runtime.nativeNav; we float a real
	// UITabBar / glass capsule over the webview for the three page tabs, and the
	// account avatar becomes a standalone glass button beside the bar (à la
	// Apple Music's search button). The account menu itself is an adaptive
	// `ContextSheet` (native sheet on iOS/Android, web bottom sheet on phones,
	// dialog on desktop) — it owns native-sheet detection, so the nav no longer
	// special-cases it here.
	const nativeNav = runtime.nativeNav?.();
	const hasNativeNav = !!nativeNav;
	let nativeReady = $state(false);
	let nativeFailed = $state(false);
	// Show the HTML pill unless the native bar is genuinely up.
	const showPill = $derived(!hasNativeNav || nativeFailed);

	// When the HTML pill is the nav (all web, plus the native fallback), it floats
	// over the bottom of the page — so reserve its occluded height the same way
	// applyInsets() does for the native bar. Without this, bottom sheets/dialogs
	// (which pad by --sysnav-inset-bottom) tuck their footer under the pill.
	// Height: pill (~3.25rem) + its bottom offset, over the safe-area inset.
	$effect(() => {
		if (!showPill) return;
		document.documentElement.style.setProperty(
			'--sysnav-inset-bottom',
			'calc(env(safe-area-inset-bottom) + 5rem)'
		);
	});

	let avatarData = $state<string | null>(null);
	// Unacknowledged ("sent") reminder/nudge count — badges the To-dos row + the
	// avatar. Sourced here directly now that the reminders live on the To-dos
	// page (no bell). Refreshed on login + every 90s.
	let reminderCount = $state(0);
	let navUnsub: (() => void) | undefined;
	let profileUnsub: (() => void) | undefined;
	let insetCleanup: (() => void) | undefined;

	async function loadReminderCount() {
		try {
			const rs = await api.getReminders();
			reminderCount = rs.filter((r) => r.status === 'sent').length;
		} catch {
			/* non-critical — logged out / standalone has no reminders */
		}
	}

	// Keep the badge fresh: load on login, poll every 90s, reset on logout.
	$effect(() => {
		if (!auth.isLoggedIn) {
			reminderCount = 0;
			return;
		}
		void loadReminderCount();
		const id = setInterval(() => void loadReminderCount(), 90_000);
		return () => clearInterval(id);
	});

	// How many conversations have unread messages (not the total message count) —
	// badged on the Chat tab so it follows the user on every screen, not just the
	// chat list. The store self-refreshes over the app-wide SSE channel, so the
	// badge stays live without any polling here. Standalone/on-device has no
	// server threads, so `summaries` stays empty and the count is 0.
	const chatUnread = $derived(conversations.summaries.filter((s) => s.unread > 0).length);

	// Wire the conversation store on login (idempotent — the chat list may also
	// start it) so the Chat-tab badge is populated and kept fresh everywhere.
	// Only on a server-backed mode; standalone has no conversations to fetch.
	$effect(() => {
		if (!auth.isLoggedIn) return;
		const mode = runtime.mode();
		if (mode !== 'hosted' && mode !== 'self-hosted') return;
		conversations.start();
		void conversations.refreshSummaries();
	});

	// Tell the web layer how much the native bar occludes at the bottom (bar
	// height + safe area, iOS only) via a CSS var, so bottom sheets / scrollable
	// content can clear the floating bar. No-op on web/macOS (insets undefined).
	async function applyInsets() {
		try {
			const i = await nativeNav?.insets?.();
			document.documentElement.style.setProperty('--sysnav-inset-bottom', `${i?.bottom ?? 0}px`);
		} catch {
			/* keep the prior value */
		}
	}

	/** The live accent as `#rrggbb` — for the bar's selected tint + the button.
	 *  Resolves `--primary` through a probe element so any color space (oklch,
	 *  display-p3) lands as plain sRGB the native side can parse. */
	function accentHex(): string | undefined {
		try {
			const probe = document.createElement('span');
			probe.style.cssText = 'color:var(--primary);position:absolute;opacity:0;pointer-events:none';
			document.body.appendChild(probe);
			const computed = getComputedStyle(probe).color.trim();
			probe.remove();
			if (!computed) return undefined;
			// Canvas round-trip: the engine normalizes ANY color space (oklch,
			// oklab, lab, display-p3, rgb) to 8-bit sRGB — robust where string
			// parsing isn't.
			const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
			if (!ctx) return undefined;
			ctx.fillStyle = '#000'; // deterministic fallback if the next assignment is rejected
			ctx.fillStyle = computed;
			ctx.fillRect(0, 0, 1, 1);
			const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
			const h = (n: number) => n.toString(16).padStart(2, '0');
			return `#${h(r)}${h(g)}${h(b)}`;
		} catch {
			return undefined;
		}
	}

	// The three page tabs live in the bar; the account avatar is a SEPARATE
	// button beside it — its own element in the nav "container", not a tab.
	// iOS renders it as a native tab-bar accessory (passed in `configure`);
	// macOS as an overlay button (`setProfileButton`).
	const ACCOUNT_ID = '__account__';
	const navItems = (): NativeNavItem[] =>
		tabs.map((t) => ({ id: t.id, title: t.label, sfSymbol: t.sf }));
	const accountButton = (): NativeNavAccessory => ({
		id: ACCOUNT_ID,
		image: avatarData ?? undefined,
		sfSymbol: avatarData ? undefined : 'person.crop.circle.fill'
	});

	function onNativeSelect(id: string) {
		if (id === ACCOUNT_ID) {
			void openAccount();
			// The avatar isn't a tab; keep the page's current tab state.
			void nativeNav?.select(navSelectedId);
			return;
		}
		const t = tabs.find((x) => x.id === id);
		if (t) void goto(resolve(t.href));
	}

	// The account menu as native sheet rows (iOS/Android), rendered by the shared
	// ContextSheet. Maps 1:1 to the web `accountMenu` body. Reactive so the sheet
	// re-presents when the avatar, reminder count or health status change.
	const accountRows = $derived.by<NativeSheetRow[]>(() => {
		const rows: NativeSheetRow[] = [
			{
				id: 'header',
				label: auth.user?.name || 'Your account',
				detail: auth.user?.email || undefined,
				image: avatarData ?? undefined,
				sfSymbol: avatarData ? undefined : 'person.crop.circle.fill',
				header: true
			},
			{
				id: 'todos',
				label: 'To-dos',
				sfSymbol: 'checklist',
				badge: reminderCount ? String(reminderCount) : undefined
			},
			{ id: 'reader', label: 'Reader', sfSymbol: 'newspaper' }
		];
		if (health.visible) {
			if (health.status === 'available')
				rows.push({
					id: 'health-connect',
					label: 'Connect health data',
					detail: 'Shape days around your sleep',
					sfSymbol: 'heart'
				});
			else if (health.status === 'setup-required')
				rows.push({
					id: 'health-setup',
					label: 'Set up health data',
					detail: 'Health Connect needs a quick step',
					sfSymbol: 'heart'
				});
			else if (health.status === 'connected')
				rows.push({ id: 'health', label: 'Health details', sfSymbol: 'heart' });
		}
		rows.push({ id: 'settings', label: 'Settings', sfSymbol: 'gearshape' });
		// Only when there's a profile to rebuild from (see hasProfile).
		if (hasProfile)
			rows.push({ id: 'recreate', label: 'Recreate schedule', sfSymbol: 'arrow.clockwise' });
		rows.push({
			id: 'logout',
			label: 'Log out',
			sfSymbol: 'rectangle.portrait.and.arrow.right',
			destructive: true
		});
		return rows;
	});

	/** Open the account menu (the ContextSheet handles native vs web presentation). */
	function openAccount() {
		menuOpen = true;
	}

	// A native account-sheet row was tapped. Close the sheet first; secondary
	// sheets (reminders, recreate, the health prompt) can't present while the
	// account sheet is still dismissing, so defer those a beat. Plain navigations
	// are safe immediately.
	function onAccountRow(rowId: string) {
		menuOpen = false;
		const afterDismiss = (fn: () => void) => setTimeout(fn, 350);
		switch (rowId) {
			case 'todos':
				void goto(resolve('/todos'));
				break;
			case 'reader':
				void goto(resolve('/reader'));
				break;
			case 'settings':
				void goto(resolve('/settings'));
				break;
			case 'recreate':
				afterDismiss(() => (confirmOpen = true));
				break;
			case 'logout':
				void logout();
				break;
			case 'health-connect':
				// HealthKit's authorization prompt is presented by the SYSTEM, not
				// through our plugin's sheet sequencing, so it silently no-ops if it
				// fires while the account sheet is still dismissing. Give it a longer
				// beat than the other deferrals (which present OUR sheets safely).
				setTimeout(() => void connectHealth(), 650);
				break;
			case 'health-setup':
			case 'health':
				void goto(resolve('/settings/health'));
				break;
		}
	}

	onMount(async () => {
		console.warn(`[pendi-nav] mount: hasNativeNav=${hasNativeNav} showPill(initial)=${showPill}`);
		if (!nativeNav) {
			console.warn('[pendi-nav] no native bridge → rendering HTML pill (this is NOT native Swift)');
			return;
		}
		try {
			avatarData = await fetchAvatarDataUrl();
		} catch {
			avatarData = null;
		}
		try {
			// Configured ONCE — the items never change, so route changes only move
			// the selection (below). Reconfiguring per-route made the bar flash
			// back to the first tab before landing on the right one.
			await nativeNav.configure({
				items: navItems(),
				selectedId: navSelectedId,
				tint: accentHex(),
				accessory: accountButton()
			});
			navUnsub = await nativeNav.onSelected(onNativeSelect);
			// macOS renders the profile as a standalone overlay button; on iOS the
			// `accessory` above IS the profile, so these no-op there.
			await nativeNav.setProfileButton({
				image: avatarData ?? undefined,
				sfSymbol: avatarData ? undefined : 'person.crop.circle.fill',
				tint: accentHex()
			});
			profileUnsub = await nativeNav.onProfileTap(() => void openAccount());
			nativeReady = true;
			console.warn('[pendi-nav] native bar configured OK → native Swift IS the bar you see');
			void applyInsets();
			// The bar's occluded height changes with rotation / safe-area shifts.
			const onResize = () => void applyInsets();
			window.addEventListener('resize', onResize);
			window.addEventListener('orientationchange', onResize);
			insetCleanup = () => {
				window.removeEventListener('resize', onResize);
				window.removeEventListener('orientationchange', onResize);
			};
		} catch (err) {
			// Unexpected (the bridge is Apple-gated) — fall back to the HTML pill.
			console.error('[pendi-nav] native configure FAILED → falling back to HTML pill:', err);
			nativeFailed = true;
		}
	});

	onDestroy(() => {
		navUnsub?.();
		profileUnsub?.();
		insetCleanup?.();
		document.documentElement.style.removeProperty('--sysnav-inset-bottom');
		if (nativeReady) {
			void nativeNav?.removeProfileButton();
			void nativeNav?.remove();
		}
	});

	// Keep the bar's highlight in sync with SvelteKit routing. select() emits no
	// event and does no rebuild, so it neither loops nor flickers. An empty id on
	// a non-tab page (e.g. Settings) clears the highlight instead of leaving the
	// previous tab lit.
	$effect(() => {
		if (nativeReady) void nativeNav?.select(navSelectedId);
	});
	// Mirror the unread-chat count onto the native bar's Chat tab (iOS renders a
	// real badge; macOS ignores it). Tracks both the count and nativeReady, so it
	// paints once the bar comes up and on every later change.
	$effect(() => {
		const n = chatUnread;
		if (!nativeReady) return;
		void nativeNav?.setBadge('chat', n ? (n > 99 ? '99+' : String(n)) : undefined);
	});
	// Re-tint / refresh the bar when the avatar OR the accent/theme changes.
	// Tracks avatarData + the prefs that drive `--primary`; activeId is read
	// untracked so this never fires per-route (which would reintroduce the
	// selection flicker).
	$effect(() => {
		// Track avatarData + the prefs that drive `--primary` (accent/theme), so
		// the bar re-tints when any of them change. Reading them into a consumed
		// const registers the dependencies without a bare expression statement.
		const tracked = [avatarData, prefs.current.accent, prefs.current.theme];
		void tracked;
		if (!untrack(() => nativeReady)) return;
		const selectedId = untrack(() => navSelectedId);
		void nativeNav?.configure({
			items: navItems(),
			selectedId,
			tint: accentHex(),
			accessory: accountButton()
		});
		void nativeNav?.setProfileButton({
			image: avatarData ?? undefined,
			sfSymbol: avatarData ? undefined : 'person.crop.circle.fill',
			tint: accentHex()
		});
		// iOS: the avatar is the container's child button, so setProfileButton is a
		// no-op there and configure() can't repaint the existing child — patch the
		// button in place. (macOS has no updateProfileButton; setProfileButton above
		// already re-creates its overlay button.)
		void nativeNav?.updateProfileButton?.({
			image: avatarData ?? undefined,
			sfSymbol: avatarData ? undefined : 'person.crop.circle.fill',
			tint: accentHex()
		});
		void applyInsets();
	});
	$effect(() => {
		if (!menuOpen || !hasNativeNav) return;
		void (async () => {
			try {
				avatarData = await fetchAvatarDataUrl();
			} catch {
				/* keep the prior icon */
			}
		})();
	});
	// When the avatar changes elsewhere (the settings page bumps `avatarSignal`),
	// pull the fresh photo into the bar right away: the web <img> via loadAvatar(),
	// and the native button via a fresh data URL (which feeds the re-config effect
	// above). Skips the initial tick — onMount already did the first load.
	$effect(() => {
		const v = avatarSignal.version;
		if (!v) return;
		void loadAvatar();
		if (hasNativeNav) {
			void (async () => {
				try {
					avatarData = await fetchAvatarDataUrl();
				} catch {
					/* keep the prior icon */
				}
			})();
		}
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
		void goto(resolve('/settings/health'));
	}

	function openSettings() {
		menuOpen = false;
		void goto(resolve('/settings'));
	}
	function openTodos() {
		menuOpen = false;
		void goto(resolve('/todos'));
	}
	function openReader() {
		menuOpen = false;
		void goto(resolve('/reader'));
	}
	function openRecreate() {
		menuOpen = false;
		confirmOpen = true;
	}
	async function logout() {
		menuOpen = false;
		await auth.logout();
		void goto(resolve('/'));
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
		href={resolve(t.href)}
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
		<span class="relative flex">
			<Icon class="size-4" />
			<!-- Unread-chat badge: rides the Chat tab's icon on every screen. -->
			{#if t.id === 'chat' && chatUnread}
				<span
					class="absolute -top-1.5 -right-1.5 flex size-4 items-center justify-center rounded-full bg-primary text-[10px] font-semibold text-primary-foreground"
				>
					{chatUnread > 9 ? '9+' : chatUnread}
				</span>
			{/if}
		</span>
		<!-- Three tabs + avatar: only the active tab shows its label (and even
		     that hides on very narrow phones); aria-label/title keep the name. -->
		{#if active}<span class="max-[389px]:hidden">{t.label}</span>{/if}
	</a>
{/snippet}

<!-- The account-menu body — shared by the web bottom sheet / dialog and (on
     iOS/Android) ignored in favour of natively-rendered `accountRows`. Reader &
     Reminders live here now that they're no longer in the bar. -->
{#snippet accountMenu()}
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
		onclick={openTodos}
		class="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm transition-colors hover:bg-muted"
	>
		<ListChecks class="size-4 shrink-0 text-muted-foreground" />
		<span class="flex-1">To-dos</span>
		{#if reminderCount}
			<span
				class="flex size-5 items-center justify-center rounded-full bg-primary text-[10px] font-semibold text-primary-foreground"
			>
				{reminderCount > 9 ? '9+' : reminderCount}
			</span>
		{/if}
	</button>
	<button
		type="button"
		onclick={openReader}
		class="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm transition-colors hover:bg-muted"
	>
		<Newspaper class="size-4 shrink-0 text-muted-foreground" />
		<span class="flex-1">Reader</span>
	</button>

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
					<span class="block text-xs text-muted-foreground"> Shape days around your sleep </span>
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
	{#if hasProfile}
		<button
			type="button"
			onclick={openRecreate}
			class="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm transition-colors hover:bg-muted"
		>
			<RefreshCw class="size-4 text-muted-foreground" /> Recreate schedule
		</button>
	{/if}

	<div class="my-1 border-t"></div>

	<button
		type="button"
		onclick={logout}
		class="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm text-destructive transition-colors hover:bg-muted"
	>
		<LogOut class="size-4" /> Log out
	</button>
{/snippet}

{#if showPill}
	<nav
		aria-label="Primary"
		class="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-1/2 z-50 flex -translate-x-1/2 items-center gap-1 rounded-full border bg-card/90 p-1 shadow-lg backdrop-blur"
	>
		{#each tabs as t (t.href)}
			{@render tabLink(t)}
		{/each}

		<!-- The avatar sits last (trailing), opening the account menu (the adaptive
		     ContextSheet below); it carries the waiting-reminders count now that
		     the bell moved in. -->
		<button
			type="button"
			aria-label="Account menu"
			onclick={openAccount}
			class={cn(
				'relative flex min-h-11 items-center justify-center rounded-full px-1.5 transition-colors',
				onSettings || menuOpen ? 'bg-primary/10' : 'hover:bg-muted'
			)}
		>
			<Avatar.Root class="size-8">
				{#if avatarUrl}
					<Avatar.Image src={avatarUrl} alt="Your profile photo" />
				{/if}
				<Avatar.Fallback class="text-xs font-medium">{initials}</Avatar.Fallback>
			</Avatar.Root>
			{#if reminderCount}
				<span
					class="absolute -top-0.5 -right-0.5 flex size-4 items-center justify-center rounded-full bg-primary text-[10px] font-semibold text-primary-foreground"
				>
					{reminderCount > 9 ? '9+' : reminderCount}
				</span>
			{/if}
		</button>
	</nav>
{/if}

<!-- The account menu — one adaptive surface for every platform: a native
     liquid-glass / Material sheet on iOS & Android, a web bottom sheet on
     phones, a dialog on desktop. Always mounted; both the web avatar (above)
     and the native accessory open it via `menuOpen`. -->
<ContextSheet
	bind:open={menuOpen}
	id="account"
	rows={accountRows}
	onRow={onAccountRow}
	title="Account"
	class="gap-0 sm:max-w-sm"
>
	{@render accountMenu()}
</ContextSheet>

<ContextSheet
	bind:open={confirmOpen}
	headed
	title="Recreate schedule?"
	description="This rebuilds your standing schedule from your current commitments, goals and amenities. It clears upcoming day-by-day changes and any custom edits — past days are untouched. There's no undo."
	class="sm:max-w-md"
>
	<div class="flex justify-end gap-2 px-2 pt-3">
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
</ContextSheet>
