<script lang="ts">
	import { onMount, onDestroy, untrack } from 'svelte';
	import type { Component } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { resolvePath } from '$lib/resolve.js';
	import type { Pathname } from '$app/types';
	import { House, Plus, Sprout, Users } from '@lucide/svelte';
	import { cn } from '@pendi/ui';
	import * as Avatar from '@pendi/ui/avatar';
	import PillTabs from '@pendi/ui/pill-tabs';
	import { auth } from '$lib/auth.svelte.js';
	import { fetchAvatarDataUrl, initialsFromName } from '$lib/avatar.js';
	import { avatarSignal } from '$lib/avatar-signal.svelte.js';
	import { conversations } from '$lib/conversations.svelte.js';
	import { prefs } from '$lib/prefs.svelte.js';
	import { runtime } from '$lib/runtime.js';
	import type { NativeNavItem, NativeNavAccessory } from '$lib/native-nav.js';
	import AccountMenu from './account-menu.svelte';
	import QuickCapture from './quick-capture.svelte';

	// Three ways to be out of the way, and they differ in what happens to
	// --sysnav-inset-bottom, which this component publishes: `suppressed` (the
	// shell's modality signal) and `tucked` (its scroll hint) both keep it, so page
	// padding never jumps; `keyboardOpen` DROPS it, because the keys own the bottom
	// of the screen and nothing should reserve 5rem for chrome that isn't there.
	// The pill is told which, never why.
	let {
		suppressed = false,
		tucked = false,
		keyboardOpen = false
	}: { suppressed?: boolean; tucked?: boolean; keyboardOpen?: boolean } = $props();

	const hidden = $derived(suppressed || keyboardOpen);

	// The menu itself is AccountMenu — the same component the desktop sidebar
	// mounts, so the two navs cannot drift. These only paint the avatar button.
	let accountOpen = $state(false);
	let accountAvatarUrl = $state<string | null>(null);
	let accountReminders = $state(0);

	// Hand-kept in sync with account-menu.svelte's navigation targets: a route the
	// menu can reach but this list forgets falls through to `tabs[0]`, and the bar
	// lights TODAY on a page that is not Today.
	const ACCOUNT_ROUTES = ['/reader', '/todos', '/projects', '/settings'];
	const onAccount = $derived(
		ACCOUNT_ROUTES.some((r) => page.url.pathname === r || page.url.pathname.startsWith(`${r}/`))
	);

	// `id` is the stable key the native bar reports on tap; `sf` is its SF Symbol
	// (Apple renders the real symbol, never the Lucide glyph).
	const tabs: {
		id: string;
		href: Pathname;
		label: string;
		icon: Component;
		sf: string;
		exact: boolean;
	}[] = [
		{ id: 'today', href: '/', label: 'Today', icon: House, sf: 'house.fill', exact: true },
		{ id: 'goals', href: '/life', label: 'Life', icon: Sprout, sf: 'leaf.fill', exact: false },
		{
			id: 'chat',
			href: '/social',
			label: 'Social',
			icon: Users,
			sf: 'person.2.fill',
			exact: false
		}
	];
	// Neither of these is a page tab — they are accessories beside the bar — but
	// the native bar reports and highlights both through the same selection
	// channel as the tabs, so they need ids in the same namespace.
	const ACCOUNT_ID = '__account__';
	const QUICK_ID = '__quick__';
	const isActive = (t: (typeof tabs)[number]) =>
		t.exact ? page.url.pathname === t.href : page.url.pathname.startsWith(t.href);
	const activeId = $derived(tabs.find(isActive)?.id ?? null);
	// Falling back to the first tab rather than to nothing keeps Today lit on a
	// cold launch, before the route resolves.
	const navSelectedId = $derived(activeId ?? (onAccount ? ACCOUNT_ID : tabs[0].id));

	const initials = $derived(initialsFromName(auth.user?.name));

	// On Apple the shell provides a real UITabBar floated OVER the webview, so the
	// HTML pill stands down for it.
	const nativeNav = runtime.nativeNav?.();
	const hasNativeNav = !!nativeNav;
	let nativeReady = $state(false);
	let nativeFailed = $state(false);
	const showPill = $derived(!hasNativeNav || nativeFailed);

	// The HTML pill's own height + bottom offset, and also applyInsets()'s answer
	// for a native bar it cannot measure: a bar that is up occludes SOMETHING, and
	// a 0 here silently un-pads every surface that clears the nav.
	const NAV_INSET_FALLBACK =
		'calc(var(--safe-area-inset-bottom, env(safe-area-inset-bottom)) + 5rem)';

	// The pill floats over the page, so it owes the same inset the native bar
	// publishes — without it, sheets and dialogs tuck their footers under it.
	$effect(() => {
		if (!showPill) return;
		if (keyboardOpen) {
			document.documentElement.style.removeProperty('--sysnav-inset-bottom');
			return;
		}
		document.documentElement.style.setProperty('--sysnav-inset-bottom', NAV_INSET_FALLBACK);
	});

	let avatarData = $state<string | null>(null);
	let destroyed = false; // read only by onMount's async continuation
	let navUnsub: (() => void) | undefined;
	let profileUnsub: (() => void) | undefined;
	let insetCleanup: (() => void) | undefined;

	// Conversations with anything unread, NOT the total message count.
	const chatUnread = $derived(conversations.summaries.filter((s) => s.unread > 0).length);

	// Idempotent — the chat list may have started it already.
	$effect(() => {
		if (!auth.isLoggedIn) return;
		const mode = runtime.mode();
		if (mode !== 'hosted' && mode !== 'self-hosted') return;
		conversations.start();
		void conversations.refreshSummaries();
	});

	// A bar is up whenever this runs, so a missing bridge method or a 0 means
	// "couldn't measure", not "nothing there" — see NAV_INSET_FALLBACK.
	async function applyInsets() {
		try {
			const bottom = (await nativeNav?.insets?.())?.bottom ?? 0;
			document.documentElement.style.setProperty(
				'--sysnav-inset-bottom',
				bottom > 0 ? `${bottom}px` : NAV_INSET_FALLBACK
			);
		} catch {
			/* keep the prior value */
		}
	}

	/** The live accent as `#rrggbb`, which is all the native side can parse —
	 *  `--primary` may be authored in any color space. */
	function accentHex(): string | undefined {
		try {
			const probe = document.createElement('span');
			probe.style.cssText = 'color:var(--primary);position:absolute;opacity:0;pointer-events:none';
			document.body.appendChild(probe);
			const computed = getComputedStyle(probe).color.trim();
			probe.remove();
			if (!computed) return undefined;
			// A canvas round-trip normalizes ANY color space to 8-bit sRGB, which
			// parsing the computed string cannot.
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

	// iOS takes the avatar as a tab-bar accessory in `configure`; macOS as an
	// overlay button through `setProfileButton`.
	const navItems = (): NativeNavItem[] =>
		tabs.map((t) => ({ id: t.id, title: t.label, sfSymbol: t.sf }));
	const accountButton = (): NativeNavAccessory => ({
		id: ACCOUNT_ID,
		image: avatarData ?? undefined,
		sfSymbol: avatarData ? undefined : 'person.crop.circle.fill',
		title: 'You'
	});
	const quickAddButton = (): NativeNavAccessory => ({
		id: QUICK_ID,
		sfSymbol: 'plus.circle.fill',
		title: 'Add'
	});

	function onNativeSelect(id: string) {
		if (id === QUICK_ID) {
			// No corrective select() here, unlike the accessory below: opening the
			// sheet tears the bar down in the same flush, so the round trip would land
			// after the bar is gone. The re-tint effect's configure() restores the
			// right selectedId when the sheet closes.
			quickOpen = true;
			return;
		}
		if (id === ACCOUNT_ID) {
			openAccount();
			// The avatar isn't a tab; keep the page's current tab state.
			void nativeNav?.select(navSelectedId);
			return;
		}
		const t = tabs.find((x) => x.id === id);
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- resolvePath wraps resolve(); the wide route union breaks resolve()'s tuple-union typing past 25 literals
		if (t) void goto(resolvePath(t.href));
	}

	function openAccount() {
		accountOpen = true;
	}

	let quickOpen = $state(false);

	// Real hrefs, not ids: PillTabs renders anchors, which is what keeps
	// middle-click, long-press open-in-new-tab and the router's hover preloading.
	const pillItems = $derived(
		tabs.map((t) => ({
			id: t.id,
			label: t.label,
			icon: t.icon,
			href: resolvePath(t.href),
			badge: t.id === 'chat' && chatUnread ? chatUnread : undefined
		}))
	);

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
			// ONCE. The items never change, and reconfiguring per route flashes the
			// bar back to the first tab before it lands on the right one — route
			// changes move the selection instead (the `select` effect below).
			await nativeNav.configure({
				items: navItems(),
				selectedId: navSelectedId,
				tint: accentHex(),
				action: quickAddButton(),
				accessory: accountButton()
			});
			navUnsub = await nativeNav.onSelected(onNativeSelect);
			// A no-op on iOS, where the `accessory` above IS the profile.
			await nativeNav.setProfileButton({
				image: avatarData ?? undefined,
				sfSymbol: avatarData ? undefined : 'person.crop.circle.fill',
				tint: accentHex()
			});
			profileUnsub = await nativeNav.onProfileTap(() => openAccount());
			// The shell can unmount mid-configure, in which case onDestroy already ran
			// with nativeReady=false and would leave this bar orphaned over the webview.
			if (destroyed) {
				navUnsub?.();
				profileUnsub?.();
				void nativeNav.removeProfileButton();
				void nativeNav.remove();
				return;
			}
			nativeReady = true;
			console.warn('[pendi-nav] native bar configured OK → native Swift IS the bar you see');
			void applyInsets();
			// Rotation and safe-area shifts change what the bar occludes.
			const onResize = () => void applyInsets();
			window.addEventListener('resize', onResize);
			window.addEventListener('orientationchange', onResize);
			insetCleanup = () => {
				window.removeEventListener('resize', onResize);
				window.removeEventListener('orientationchange', onResize);
			};
		} catch (err) {
			// Unexpected — the bridge is Apple-gated — so fall back to the HTML pill.
			console.error('[pendi-nav] native configure FAILED → falling back to HTML pill:', err);
			nativeFailed = true;
		}
	});

	onDestroy(() => {
		destroyed = true;
		navUnsub?.();
		profileUnsub?.();
		insetCleanup?.();
		document.documentElement.style.removeProperty('--sysnav-inset-bottom');
		if (nativeReady) {
			void nativeNav?.removeProfileButton();
			void nativeNav?.remove();
		}
	});

	// The HTML pill can just hide in CSS, but the native bar is drawn OVER the
	// webview and has to be torn down or it floats above the sheet. The re-tint
	// effect below re-creates it when `hidden` clears.
	$effect(() => {
		if (hidden && untrack(() => nativeReady)) {
			void nativeNav?.remove();
			document.documentElement.style.removeProperty('--sysnav-inset-bottom');
		}
	});

	// Unguarded because select() emits no event and does no rebuild, so it can
	// neither loop nor flicker.
	$effect(() => {
		if (nativeReady && !hidden) void nativeNav?.select(navSelectedId);
	});
	// macOS ignores the badge; iOS draws a real one.
	$effect(() => {
		const n = chatUnread;
		if (!nativeReady) return;
		void nativeNav?.setBadge('chat', n ? (n > 99 ? '99+' : String(n)) : undefined);
	});
	$effect(() => {
		// The dependency list, read into a consumed const so it registers without a
		// bare expression statement. `navSelectedId` is deliberately NOT among them:
		// reading it tracked would re-configure per route, which is the selection
		// flicker `configure` is called once to avoid.
		const tracked = [avatarData, prefs.current.accent, prefs.current.theme, hidden];
		void tracked;
		if (!untrack(() => nativeReady)) return;
		if (hidden) return;
		const selectedId = untrack(() => navSelectedId);
		void nativeNav?.configure({
			items: navItems(),
			selectedId,
			tint: accentHex(),
			action: quickAddButton(),
			accessory: accountButton()
		});
		void nativeNav?.setProfileButton({
			image: avatarData ?? undefined,
			sfSymbol: avatarData ? undefined : 'person.crop.circle.fill',
			tint: accentHex()
		});
		// Neither call above repaints iOS's avatar: setProfileButton no-ops there and
		// configure() cannot touch an existing child button. macOS has no
		// updateProfileButton, hence the optional call.
		void nativeNav?.updateProfileButton?.({
			image: avatarData ?? undefined,
			sfSymbol: avatarData ? undefined : 'person.crop.circle.fill',
			tint: accentHex()
		});
		void applyInsets();
	});
	$effect(() => {
		if (!accountOpen || !hasNativeNav) return;
		void (async () => {
			try {
				avatarData = await fetchAvatarDataUrl();
			} catch {
				/* keep the prior icon */
			}
		})();
	});
	// The web `<img>` trigger already reflects AccountMenu's own avatarSignal watch;
	// this is the native button's copy of it.
	$effect(() => {
		const v = avatarSignal.version;
		// Version 0 is the initial tick, which onMount's first load already covers.
		if (!v) return;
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
</script>

{#if showPill}
	<nav
		aria-label="Primary"
		inert={hidden || tucked}
		class={cn(
			'fixed bottom-[calc(var(--safe-area-inset-bottom,env(safe-area-inset-bottom))+1rem)] left-1/2 z-50 flex -translate-x-1/2 items-center gap-1 rounded-full border bg-card/95 p-1 shadow-lg backdrop-blur transition-[transform,opacity] duration-200 ease-out motion-reduce:transition-none',
			hidden || tucked
				? 'pointer-events-none translate-y-[calc(100%+2rem)] opacity-0'
				: 'translate-y-0 opacity-100'
		)}
	>
		<!-- `navSelectedId` rather than `activeId`, so the pill shares the native
		     bar's cold-launch fallback. On an account route it is the avatar's id,
		     which matches no tab, and PillTabs correctly parks its indicator. -->
		<PillTabs items={pillItems} activeId={navSelectedId} />

		<!-- Opens a sheet rather than navigating, so it never carries a selected
		     state — otherwise the same anatomy as the tabs. -->
		<button
			type="button"
			aria-label="Quick add"
			title="Quick add"
			onclick={() => (quickOpen = true)}
			class="flex min-h-11 min-w-11 flex-col items-center justify-center gap-0.5 rounded-full px-2 font-medium text-foreground/60 transition-[color,background-color,scale] duration-150 ease-out hover:bg-muted/70 hover:text-foreground/80 motion-safe:active:scale-95 motion-reduce:transition-none"
		>
			<Plus class="size-5" />
			<span class="text-[11px] leading-none whitespace-nowrap">Add</span>
		</button>

		<!-- Outside PillTabs' sliding indicator, so it paints its own fill. -->
		<button
			type="button"
			aria-label="You"
			title="You"
			aria-current={onAccount ? 'page' : undefined}
			onclick={openAccount}
			class={cn(
				'relative flex min-h-11 min-w-11 flex-col items-center justify-center gap-0.5 rounded-full px-2 font-medium transition-[color,background-color,scale] duration-150 ease-out motion-safe:active:scale-95 motion-reduce:transition-none',
				onAccount
					? 'text-primary'
					: 'text-foreground/60 hover:bg-muted/70 hover:text-foreground/80',
				(onAccount || accountOpen) && 'bg-primary/10'
			)}
		>
			<span class="relative flex">
				<Avatar.Root class="size-7">
					{#if accountAvatarUrl}
						<Avatar.Image src={accountAvatarUrl} alt="Your profile photo" />
					{/if}
					<Avatar.Fallback class="text-[10px] font-medium">{initials}</Avatar.Fallback>
				</Avatar.Root>
				{#if accountReminders}
					<span
						class="absolute -top-0.5 -right-0.5 flex size-4 items-center justify-center rounded-full bg-primary text-[10px] font-semibold text-primary-foreground"
					>
						{accountReminders > 9 ? '9+' : accountReminders}
					</span>
				{/if}
			</span>
			<span class={cn('text-[11px] leading-none whitespace-nowrap', onAccount && 'font-semibold')}
				>You</span
			>
		</button>
	</nav>
{/if}

<!-- Mounted even when the native bar means there is no HTML pill, because the
     bar's profile accessory still has to be able to open it. -->
<AccountMenu
	bind:open={accountOpen}
	bind:avatarUrl={accountAvatarUrl}
	bind:reminderCount={accountReminders}
	{avatarData}
/>

<!-- Its ResponsiveModal is what declares the overlay that suppresses this pill. -->
<QuickCapture bind:open={quickOpen} />
