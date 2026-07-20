<script lang="ts">
	// The adaptive shell. Defaults to the current chrome (centered pages +
	// bottom NavPill) — a no-op unless the active dashboard is a wide type
	// (tablet/desktop) AND the viewport is wide enough, in which case it switches
	// to a sidebar nav + full-bleed content. Mounted by the web shell AND the
	// native DESKTOP shell; phones/tablets keep their platform nav (the iOS
	// glass bar / bottom pill), so the sidebar never reaches mobile.
	import { type Snippet } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { dashboards, KNOWN_TYPES } from '@pendi/widgets';
	import NavPill from './nav-pill.svelte';
	import AppSidebar from './app-sidebar.svelte';
	import ThemeBackdrop from './theme-backdrop.svelte';
	import AppChromeTop from './app-chrome-top.svelte';
	import { overlay } from '@pendi/ui/overlay';

	let {
		children,
		showNav = true,
		showBackground
	}: {
		children: Snippet;
		showNav?: boolean;
		/** Render the user's app-wide background (post-login surfaces only). The
		 *  shells pass their own auth-aware gate; defaults to following showNav. */
		showBackground?: boolean;
	} = $props();

	const backdropOn = $derived(showBackground ?? showNav);

	// Init synchronously in the script body (the web shell is client-only) so the
	// very first paint already knows the active dashboard's type — no flash from
	// the centered/bottom-nav default to the sidebar chrome.
	dashboards.init(KNOWN_TYPES);

	// A viewport floor: a "desktop" dashboard chosen on a phone still falls back to
	// the bottom pill so it stays usable (the type is a preference, not a footgun).
	const wide = new MediaQuery('(min-width: 768px)');
	const type = $derived(dashboards.active.type);
	const sidebar = $derived(showNav && wide.current && (type === 'desktop' || type === 'tablet'));

	// Scroll-aware pill: reading down tucks it out of the way, scrolling up (or
	// pausing, or nearing either end of the page) brings it back. Driven here so
	// the pill stays dumb — it just receives `tucked` and slides, while STILL
	// publishing --sysnav-inset-bottom (a tucked pill returns any moment, so page
	// padding must not jump). Under prefers-reduced-motion it never tucks.
	let navTucked = $state(false);
	$effect(() => {
		if (sidebar || !showNav) {
			navTucked = false;
			return;
		}
		const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
		let lastY = window.scrollY;
		let idle: ReturnType<typeof setTimeout> | undefined;
		const onScroll = () => {
			if (reduced.matches) {
				navTucked = false;
				return;
			}
			const y = window.scrollY;
			const dy = y - lastY;
			lastY = y;
			// Idle reveal keeps the nav reachable for keyboard/switch users too
			// (the tucked pill is inert until it returns).
			if (idle) clearTimeout(idle);
			idle = setTimeout(() => (navTucked = false), 1500);
			const max = document.documentElement.scrollHeight - window.innerHeight;
			if (y <= 48 || y >= max - 8) navTucked = false;
			else if (dy > 4) navTucked = true;
			else if (dy < -4) navTucked = false;
		};
		window.addEventListener('scroll', onScroll, { passive: true });
		return () => {
			window.removeEventListener('scroll', onScroll);
			if (idle) clearTimeout(idle);
			navTucked = false;
		};
	});
</script>

<!-- The user's app-wide background — one mount, pinned behind everything the
     shell renders (the component itself is fixed + negative z-index). -->
{#if backdropOn}
	<ThemeBackdrop />
{/if}

<!-- The page renders in exactly ONE place; the chrome flips around it via
     classes (`contents` wrappers are layout-neutral in pill mode). Rendering
     children in per-chrome branches would DESTROY and remount the whole page
     on every mobile↔desktop board switch — losing scroll, re-fetching the
     plan — so keep the render site stable and swap only sidebar/pill. -->
<div class={sidebar ? 'flex min-h-svh' : 'contents'}>
	{#if sidebar}
		<AppSidebar />
	{/if}
	<div class={sidebar ? 'min-w-0 flex-1' : 'contents'}>
		<!-- Inside the content column (not above the flex row) so it never offsets
		     the sticky h-svh sidebar's footer or add a spurious page scrollbar.
		     It publishes its measured height as --app-chrome-top, which the
		     viewport-fit pages subtract so they stay exactly one viewport tall. -->
		{#if showNav}
			<AppChromeTop />
		{/if}
		{@render children()}
	</div>
</div>
{#if !sidebar && showNav}
	<NavPill suppressed={overlay.open} tucked={navTucked} />
{/if}
