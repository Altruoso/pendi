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

	// Presentational visibility control, driven by the container (app-shell). When a
	// bottom sheet / dialog opens, the shell sets `suppressed` and the pill slides out
	// of the way — it never learns WHY, it just hides. This keeps the sheet↔pill
	// coordination in the container that renders both, not in here. `tucked` is the
	// container's scroll-aware hint (reading direction, not modality): the pill
	// slides out the same way but KEEPS publishing --sysnav-inset-bottom, so page
	// padding never jumps while it's merely tucked.
	//
	// `keyboardOpen` is a THIRD kind of hidden, and the only one that also drops
	// --sysnav-inset-bottom: an on-screen keyboard owns the bottom of the screen, so
	// the pill must get out of the way (a floating pill over the keys, or worse
	// stranded above them by WebKit's page pan) AND stop making the composer reserve
	// 5rem for chrome that isn't there — which is what left a band of dead space
	// between the input and the keys.
	let {
		suppressed = false,
		tucked = false,
		keyboardOpen = false
	}: { suppressed?: boolean; tucked?: boolean; keyboardOpen?: boolean } = $props();

	// Every "the nav must not be visible right now" reason, collapsed. The native
	// Liquid Glass bar is drawn OVER the webview, so it has to be torn down for any
	// of them, not merely hidden.
	const hidden = $derived(suppressed || keyboardOpen);

	// The account menu's open state + the values its trigger needs. The rich menu
	// (body, native rows, handlers) lives in AccountMenu — the same component the
	// desktop sidebar mounts — so the two navs can never drift. We just bind the
	// loaded photo + reminders back out to paint this pill's avatar button.
	let accountOpen = $state(false);
	let accountAvatarUrl = $state<string | null>(null);
	let accountReminders = $state(0);

	// Routes reached from the account/profile menu (Reader, Todos, Projects,
	// Settings) — none belong to a page tab, so the profile avatar reads as
	// "selected" on any of them. Kept in sync with account-menu.svelte's
	// navigation targets: a route the menu can reach but this list forgets falls
	// through to `tabs[0]`, and the bar lights TODAY on a page that is not Today.
	const ACCOUNT_ROUTES = ['/reader', '/todos', '/projects', '/settings'];
	const onAccount = $derived(
		ACCOUNT_ROUTES.some((r) => page.url.pathname === r || page.url.pathname.startsWith(`${r}/`))
	);

	// Every tab keeps a short persistent label (recognition over recall), like
	// the native bar's titles. `id` is the stable key the native Liquid Glass
	// bar reports on tap; `sf` is its SF Symbol (iOS/macOS render the real
	// symbol, not the Lucide glyph).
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
	// The account avatar's stable id. It's a SEPARATE element beside the tabs
	// (an accessory), not a page tab — but the native bar still highlights it by
	// this id when the user is on Settings (its home), so it reads as selected.
	const ACCOUNT_ID = '__account__';
	// Quick capture's stable id. Like the avatar it sits in the bar without being
	// a page — the native bar reports it through the same selection channel, and
	// we open the shared QuickCapture sheet instead of navigating.
	const QUICK_ID = '__quick__';
	// Three tabs (Today · Life · Social) followed by the avatar at the trailing
	// end — matching iOS, where the account button is a separate accessory after
	// the bar. Reader and Reminders live in the account menu (the avatar sheet),
	// keeping the bar to the three the user reaches for most.
	const isActive = (t: (typeof tabs)[number]) =>
		t.exact ? page.url.pathname === t.href : page.url.pathname.startsWith(t.href);
	// The lit tab id, or null on routes with no tab of their own (e.g. settings).
	const activeId = $derived(tabs.find(isActive)?.id ?? null);
	// What the native bar highlights: the active tab; the account avatar on any
	// account route (its home — so the profile button reads as selected);
	// otherwise the first tab. Defaulting to the first tab keeps Home lit on open
	// even before the route resolves.
	const navSelectedId = $derived(activeId ?? (onAccount ? ACCOUNT_ID : tabs[0].id));

	const initials = $derived(initialsFromName(auth.user?.name));

	// ── Native Liquid Glass bottom nav (iOS / macOS) ────────────────────────
	// On Apple the native shell provides runtime.nativeNav; we float a real
	// UITabBar / glass capsule over the webview for the three page tabs, and the
	// account avatar becomes a standalone glass button beside the bar (à la
	// Apple Music's search button). The account menu itself is an adaptive
	// `ResponsiveModal` (inside AccountMenu) — it owns native-sheet detection, so the
	// nav no longer special-cases it here.
	const nativeNav = runtime.nativeNav?.();
	const hasNativeNav = !!nativeNav;
	let nativeReady = $state(false);
	let nativeFailed = $state(false);
	// Show the HTML pill unless the native bar is genuinely up.
	const showPill = $derived(!hasNativeNav || nativeFailed);

	// What the bottom nav occludes when nothing can measure it: the HTML pill's own
	// height (~3.25rem) + its bottom offset, over the safe-area inset. It's also
	// applyInsets()'s answer for an unmeasurable native bar — better a hair of slack
	// than a 0, which silently un-pads every surface that clears the nav.
	const NAV_INSET_FALLBACK =
		'calc(var(--safe-area-inset-bottom, env(safe-area-inset-bottom)) + 5rem)';

	// When the HTML pill is the nav (all web, plus the native fallback), it floats
	// over the bottom of the page — so reserve its occluded height the same way
	// applyInsets() does for the native bar. Without this, bottom sheets/dialogs
	// (which pad by --sysnav-inset-bottom) tuck their footer under the pill.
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

	// How many conversations have unread messages (not the total message count) —
	// badged on the Social tab so it follows the user on every screen, not just
	// the chat list. The store self-refreshes over the app-wide SSE channel, so
	// the badge stays live without any polling here. Standalone/on-device has no
	// server threads, so `summaries` stays empty and the count is 0.
	const chatUnread = $derived(conversations.summaries.filter((s) => s.unread > 0).length);

	// Wire the conversation store on login (idempotent — the chat list may also
	// start it) so the Social-tab badge is populated and kept fresh everywhere.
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
	// A bar is up whenever this runs, so it DOES occlude something: a missing
	// bridge method or a 0 is "couldn't measure", not "nothing there" — fall back
	// to the pill's height rather than publishing a 0 the whole app pads by.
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
	const navItems = (): NativeNavItem[] =>
		tabs.map((t) => ({ id: t.id, title: t.label, sfSymbol: t.sf }));
	const accountButton = (): NativeNavAccessory => ({
		id: ACCOUNT_ID,
		image: avatarData ?? undefined,
		sfSymbol: avatarData ? undefined : 'person.crop.circle.fill',
		title: 'You'
	});
	// Quick capture on the native bar — the same door the HTML pill's "+" opens,
	// with the same caption, so the two chromes read identically.
	const quickAddButton = (): NativeNavAccessory => ({
		id: QUICK_ID,
		sfSymbol: 'plus.circle.fill',
		title: 'Add'
	});

	function onNativeSelect(id: string) {
		if (id === QUICK_ID) {
			// No corrective select() here: UIKit has already animated the selection
			// onto "Add" before the delegate fires, and opening the sheet tears the
			// bar down in the same flush — so a select() would be a webview round
			// trip that lands after the bar is gone. The re-tint effect's configure()
			// restores the right selectedId when the sheet closes.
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

	/** Open the account menu (AccountMenu's ResponsiveModal handles presentation). */
	function openAccount() {
		accountOpen = true;
	}

	// Quick capture — the most frequent action (a to-do, a reminder, an event)
	// gets an ambient door on the pill. The sheet itself is the QuickCapture
	// component's ResponsiveModal (mounted below, the AccountMenu pattern), so
	// opening it declares an overlay and the shell suppresses this pill.
	let quickOpen = $state(false);

	// The HTML pill's tabs, shaped for the generic PillTabs (it stays dumb: ids
	// in, real hrefs out — anchors keep middle-click, long-press open-in-new-tab
	// and the router's hover preloading, which a button-only pill lost). The
	// unread-chat badge rides the Social item.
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
			// Configured ONCE — the items never change, so route changes only move
			// the selection (below). Reconfiguring per-route made the bar flash
			// back to the first tab before landing on the right one.
			await nativeNav.configure({
				items: navItems(),
				selectedId: navSelectedId,
				tint: accentHex(),
				action: quickAddButton(),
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
			profileUnsub = await nativeNav.onProfileTap(() => openAccount());
			// The shell can unmount the pill mid-configure (flipping to the desktop
			// sidebar); onDestroy already ran with nativeReady=false, so tear the
			// just-created bar down here instead of leaving an orphan over the webview.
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

	// While a modal/sheet is open the shell sets `suppressed` (and the keyboard sets
	// `keyboardOpen`); remove the native bar so it doesn't float over the sheet or
	// the keys (the HTML pill just hides via CSS, but the native bar is drawn OVER
	// the webview and must be torn down). The re-tint/reconfigure effect re-creates
	// it when `hidden` clears.
	$effect(() => {
		if (hidden && untrack(() => nativeReady)) {
			void nativeNav?.remove();
			document.documentElement.style.removeProperty('--sysnav-inset-bottom');
		}
	});

	// Keep the bar's highlight in sync with SvelteKit routing. select() emits no
	// event and does no rebuild, so it neither loops nor flickers. An empty id on
	// a non-tab page (e.g. Settings) clears the highlight instead of leaving the
	// previous tab lit.
	$effect(() => {
		if (nativeReady && !hidden) void nativeNav?.select(navSelectedId);
	});
	// Mirror the unread-chat count onto the native bar's Social tab (iOS renders a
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
		const tracked = [avatarData, prefs.current.accent, prefs.current.theme, hidden];
		void tracked;
		if (!untrack(() => nativeReady)) return;
		// While a modal or the keyboard is up the bar is removed (see the suppress
		// effect below); don't rebuild it here. This also re-creates it when `hidden`
		// clears.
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
		if (!accountOpen || !hasNativeNav) return;
		void (async () => {
			try {
				avatarData = await fetchAvatarDataUrl();
			} catch {
				/* keep the prior icon */
			}
		})();
	});
	// When the avatar changes elsewhere (the settings page bumps `avatarSignal`),
	// pull the fresh photo into the native button right away. The web `<img>`
	// trigger reflects AccountMenu's own avatarSignal watch via `accountAvatarUrl`.
	// Skips the initial tick — onMount already did the first load.
	$effect(() => {
		const v = avatarSignal.version;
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
		<!-- Highlight off `navSelectedId`, not raw route matching, so the pill
		     shares the native bar's "default to Today" fallback — otherwise a cold
		     launch where `page.url.pathname` isn't yet exactly "/" leaves no tab
		     lit. On account routes navSelectedId is the avatar's id, which matches
		     no tab, so PillTabs parks its indicator (correct: the avatar lights up
		     instead). -->
		<PillTabs items={pillItems} activeId={navSelectedId} />

		<!-- Quick capture: the ambient "+" between the tabs and the avatar. Same
		     anatomy as the tabs (glyph + persistent caption, 44px floor, press
		     dip) but it opens a sheet instead of navigating, so it never carries
		     a selected state. -->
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

		<!-- The avatar sits last (trailing), opening the account menu (AccountMenu's
		     adaptive ResponsiveModal); it carries the waiting-reminders count now that
		     the bell moved in. It mirrors the tabs' anatomy — persistent label under
		     the glyph, 44px floor, press dip — but keeps its own fill since it lives
		     outside PillTabs' sliding indicator. -->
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

<!-- The shared account menu. Always mounted (even with the native bar, which has
     no HTML pill) so the bar's profile accessory can open it; it loads the photo
     + reminder count and binds them back out for the pill avatar above. -->
<AccountMenu
	bind:open={accountOpen}
	bind:avatarUrl={accountAvatarUrl}
	bind:reminderCount={accountReminders}
	{avatarData}
/>

<!-- The quick-capture sheet (a ResponsiveModal — it declares the overlay that
     suppresses this pill while open). Mounted here like AccountMenu so every
     shell that renders the pill gets it, mobile native included. -->
<QuickCapture bind:open={quickOpen} />
