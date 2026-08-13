<script lang="ts">
	// The native shell: connection store, runtime wiring for the shared app
	// (@pendi/app-core), biometric gate, and the /welcome funnel. Pages, nav,
	// and the api layer all come from app-core — same as the web shell.
	import './layout.css';
	import { onMount } from 'svelte';
	import { goto, afterNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import { MediaQuery } from 'svelte/reactivity';
	import favicon from '$lib/assets/favicon.svg';
	import { Toaster } from '@pendi/ui/sonner';
	import { Button } from '@pendi/ui/button';
	import {
		api,
		appLock,
		auth,
		health,
		prefs,
		connectLive,
		disconnectLive,
		ensureOnboarded,
		resetOnboardingStatus,
		initStorePurchaseSync,
		createNavTuck,
		keyboard
	} from '@pendi/app-core';
	import NavPill from '@pendi/app-core/components/nav-pill';
	import AppShell from '@pendi/app-core/components/app-shell';
	import ThemeBackdrop from '@pendi/app-core/components/theme-backdrop';
	import AppChromeTop from '@pendi/app-core/components/app-chrome-top';
	import { overlay } from '@pendi/ui/overlay';
	import { DEFAULT_API_URL } from '$lib/api';
	import { conn } from '$lib/conn.svelte';
	import { byok } from '$lib/byok.svelte';
	import { initNativeRuntime } from '$lib/runtime';
	import { initDeepLinks, initShareInbox } from '$lib/deep-link';
	import { trackKeyboardInset } from '$lib/keyboard';
	import { IS_APPLE, IS_MOBILE } from '$lib/platform';

	let { children } = $props();
	let ready = $state(false);
	let locked = $state(false);

	async function unlock() {
		locked = !(await appLock.ensureUnlocked());
	}

	onMount(async () => {
		try {
			await conn.init(DEFAULT_API_URL);
			await byok.init(); // BYOK keys (on-device chat/AI) — before the api boots
			await initNativeRuntime();
		} catch (e) {
			// A boot failure (e.g. the embedded on-device database) must never leave
			// the app hanging on the blank splash — fall through so `ready` is still
			// set and the funnel/pages can surface the error.
			console.error('native runtime init failed', e);
		}
		// Store transactions that land OUTSIDE a foreground purchase — renewals,
		// Ask to Buy approvals, store offer-code redemptions, refunds — each get
		// revalidated server-side. Registering BEFORE auth.restore() (below) is
		// correct by design: anything arriving pre-login buffers in app-core and
		// flushes right after the session's entitlement hydrates, so an early
		// event is never dropped. No-op off mobile (no IAP bridge).
		initStorePurchaseSync();
		// On-screen IAP smoke-test panel (raw bridge QA — kept for the #99 Play
		// Billing bring-up): the mobile-sim Web Inspector can't evaluate console
		// input, so testing happens in-app. Dev builds only, dormant unless opted
		// in — run once in the webview console:
		//   localStorage.setItem('pendi:iap-test', '1')
		if (import.meta.env.DEV && IS_MOBILE && localStorage.getItem('pendi:iap-test')) {
			void import('$lib/iap-smoke-test').then((m) => m.mountIapSmokeTest());
		}
		void initDeepLinks(); // catch the Discord OAuth pendi:// return trip
		// Publish the real system-bar insets as CSS vars (--safe-area-inset-*) so
		// sheets + the pill clear the Android nav bar (env is 0 there). Auto-inits on
		// import and polls for Tauri, so it's native-only — never imported by web/app-core.
		void import('@saurl/tauri-plugin-safe-area-insets-css-api');
		// On Apple, open following the OS appearance in SF Pro by default (first
		// run only — a saved choice always wins).
		prefs.init(IS_APPLE ? { theme: 'system', appFont: 'apple' } : undefined);
		void health.init(); // non-blocking; inert off mobile
		void appLock.init(); // load the app-lock opt-in + availability (never prompts)
		if (conn.configured) {
			if (conn.mode !== 'local') void auth.restore();
			// Biometric gate only when the user opted in (Settings → Advanced);
			// instant pass-through otherwise and on desktop.
			await unlock();
			// Heal the local-profile marker for profiles created before it existed,
			// so a later logout can offer to resume them (see /welcome). Cheap local
			// read, only in local mode when we haven't recorded one yet.
			if (conn.mode === 'local' && !conn.hasLocalProfile) {
				void api
					.getProfile()
					.then((p) => {
						if (p?.name) void conn.markLocalProfile(p.name);
					})
					.catch(() => {});
			}
		}
		ready = true;
		// Surface anything shared INTO Pendi (Android has no pendi:// trampoline, so
		// this is the only path there; on iOS it backs up the deep link). After `ready`
		// so the funnel has settled before we navigate to /share.
		void initShareInbox();
	});

	// Keyboard/viewport truth: lifts bottom-pinned UI (the chat composer) above the
	// on-screen keyboard, cancels WebKit's page pan, and keeps
	// `--safe-area-inset-bottom` honest across keyboard transitions. Publishes
	// `--kb-inset-bottom` and drives the shared `keyboard` store (which hides the nav
	// pill below). Mobile only, so desktop pinch-zoom can't fake an inset.
	onMount(() => (IS_MOBILE ? trackKeyboardInset() : undefined));

	// Reactive funnel: any unconfigured state (fresh install, logout via the
	// shared NavPill → token.clear → conn.reset) lands on /welcome.
	const onWelcome = $derived(page.url.pathname.startsWith('/welcome'));
	const onLink = $derived(page.url.pathname.startsWith('/link'));
	// Legal docs are reachable during the consent step — never gate them.
	const onLegal = $derived(page.url.pathname === '/privacy' || page.url.pathname === '/terms');
	// The share-target flow is full-screen + out-of-band with its own header and Send
	// bar; the floating NavPill would overlap it.
	const onShareTarget = $derived(page.url.pathname === '/share');

	// Chat conversation views are immersive (a full-screen thread) — hide the nav
	// there so the floating pill never sits over the composer; it returns on the
	// chat list and everywhere else.
	const onChat = $derived(
		page.url.pathname.startsWith('/social/f/') || page.url.pathname.startsWith('/social/c/')
	);
	// Route any unconfigured state to /welcome. Run it BOTH reactively (a logout
	// flips conn.configured without navigating) AND after every navigation: on
	// logout the shared account menu also goto('/')s, which can abort the reactive
	// goto('/welcome') mid-flight — the pathname never becomes /welcome, so the
	// $effect's deps don't change and it won't re-fire, leaving the today page
	// stuck loading against a dead session. afterNavigate re-checks once '/' lands
	// and completes the funnel. Idempotent: on /welcome the guard is false.
	function funnelToWelcome(): void {
		if (ready && !conn.configured && !onWelcome && !onLink) {
			void goto('/welcome', { replaceState: true });
		}
	}
	$effect(funnelToWelcome);
	afterNavigate(funnelToWelcome);

	// Gate a signed-in REMOTE account that hasn't finished onboarding (no saved
	// profile → never accepted Privacy/Terms) into the profile wizard. Local/BYOK
	// have no account (auth.isLoggedIn is false) so they're never gated; /welcome*
	// is already exempt, so the wizard target doesn't loop. Fail open on error.
	$effect(() => {
		if (!ready || !conn.configured || conn.mode === 'local' || !auth.isLoggedIn) return;
		if (onWelcome || onLink || onLegal) return;
		let cancelled = false;
		void ensureOnboarded()
			.then((complete) => {
				if (!cancelled && !complete) void goto('/welcome/profile', { replaceState: true });
			})
			.catch(() => {
				/* fail open */
			});
		return () => {
			cancelled = true;
		};
	});

	// One app-wide SSE stream for the signed-in session (not just the chat list)
	// so live updates reach every page. connectLive is idempotent + a no-op off
	// the server-backed modes (local/byok have no stream).
	$effect(() => {
		if (auth.isLoggedIn) connectLive();
		else {
			disconnectLive();
			resetOnboardingStatus();
		}
	});

	// The shared nav, once there's something to navigate: a signed-in remote
	// session or a local profile.
	const showNav = $derived(
		ready &&
			conn.configured &&
			!onWelcome &&
			!onLink &&
			!onShareTarget &&
			!onChat &&
			(auth.isLoggedIn || conn.mode === 'local')
	);

	// The user's app-wide background follows every post-login surface — including
	// the immersive chat + share views the nav pill hides on — never the /welcome
	// funnel or the link trampolines.
	const showBackground = $derived(
		ready && conn.configured && !onWelcome && !onLink && (auth.isLoggedIn || conn.mode === 'local')
	);

	const wide = new MediaQuery('(min-width: 640px)');

	// Scroll-aware pill, same as the web/desktop AppShell — this mobile branch
	// mounts its own NavPill (bypassing AppShell to keep the platform nav), so it
	// has to opt in explicitly. It only ever moves the HTML pill: where the nav is
	// the iOS 26 glass bar, NavPill renders no pill at all and simply ignores
	// `tucked` — correct, since that bar is platform chrome drawn over the webview
	// and stays put.
	const navTuck = createNavTuck(() => IS_MOBILE && showNav);
</script>

<svelte:head><link rel="icon" href={favicon} /></svelte:head>

<!-- Safe-zone scrims: content scrolls full-bleed under the status bar / notch
     and the home-indicator zone, so it fades into the surface at both — the
     shared edge-scrim utilities (see @pendi/ui app.css). Under the z-50 pill. -->
<div class="edge-scrim-t z-40" aria-hidden="true"></div>
<div class="edge-scrim-b z-40" aria-hidden="true"></div>

<Toaster
	position={wide.current ? 'bottom-right' : 'top-center'}
	mobileOffset={{ top: 'calc(env(safe-area-inset-top, 0px) + 12px)' }}
/>

{#if !ready}
	<div class="grid min-h-[calc(100svh-env(safe-area-inset-top))] place-items-center">
		<p class="font-display text-lg font-semibold text-primary">Pendi</p>
	</div>
{:else if locked}
	<div class="grid min-h-[calc(100svh-env(safe-area-inset-top))] place-items-center px-5">
		<div class="space-y-4 text-center">
			<p class="font-display text-lg font-semibold text-primary">Pendi</p>
			<p class="text-sm text-muted-foreground">Locked</p>
			<Button type="button" onclick={unlock}>Unlock</Button>
		</div>
	</div>
{:else if IS_MOBILE}
	<!-- Phones/tablets keep the platform nav: the iOS glass bar / HTML pill.
	     (This branch bypasses AppShell, so mount the top chrome AND the app-wide
	     background backdrop here too. AppChromeTop carries the verify banner and
	     publishes --app-chrome-top, so the viewport-fit pages subtract it here
	     exactly as they do under the shell.) -->
	{#if showBackground}
		<ThemeBackdrop />
	{/if}
	{#if showNav}
		<AppChromeTop />
	{/if}
	{@render children()}
	{#if showNav}
		<NavPill suppressed={overlay.open} tucked={navTuck.tucked} keyboardOpen={keyboard.open} />
	{/if}
{:else}
	<!-- Desktop native gets the same adaptive shell as the web: a sidebar +
	     full-bleed content when the active dashboard is a wide type, the
	     bottom pill otherwise — switching boards swaps the chrome live. -->
	<AppShell {showNav} {showBackground}>
		{@render children()}
	</AppShell>
{/if}
