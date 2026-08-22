<script lang="ts">
	// The adaptive shell: centered pages plus the bottom NavPill, switching to a
	// sidebar nav and full-bleed content only when the active dashboard is a wide
	// type AND the viewport is wide enough. Mounted by the web shell and the native
	// DESKTOP shell, so the sidebar never reaches a phone or tablet — those keep
	// their platform nav.
	import { type Snippet } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { dashboards, KNOWN_TYPES } from '@pendi/widgets';
	import NavPill from './nav-pill.svelte';
	import AppSidebar from './app-sidebar.svelte';
	import ThemeBackdrop from './theme-backdrop.svelte';
	import AppChromeTop from './app-chrome-top.svelte';
	import { overlay } from '@pendi/ui/overlay';
	import { createNavTuck } from '$lib/nav-tuck.svelte.js';
	import { keyboard } from '$lib/keyboard.svelte.js';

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

	// Synchronously in the script body, so the very first paint already knows the
	// active dashboard's type and cannot flash the bottom-nav default before the
	// sidebar chrome.
	dashboards.init(KNOWN_TYPES);

	// A viewport floor: a "desktop" dashboard chosen on a phone still falls back to
	// the bottom pill, because the type is a preference and not a footgun.
	const wide = new MediaQuery('(min-width: 768px)');
	const type = $derived(dashboards.active.type);
	const sidebar = $derived(showNav && wide.current && (type === 'desktop' || type === 'tablet'));

	// Shared with the native mobile shell, which mounts its own pill and bypasses
	// this component, so the behaviour lives in createNavTuck.
	const navTuck = createNavTuck(() => !sidebar && showNav);
</script>

{#if backdropOn}
	<ThemeBackdrop />
{/if}

<!-- The page renders in exactly ONE place and the chrome flips around it via
     classes. Rendering children in per-chrome branches would DESTROY and remount
     the whole page on every mobile↔desktop board switch, losing scroll and
     re-fetching the plan. -->
<div class={sidebar ? 'flex min-h-svh' : 'contents'}>
	{#if sidebar}
		<AppSidebar />
	{/if}
	<div class={sidebar ? 'min-w-0 flex-1' : 'contents'}>
		<!-- Inside the content column rather than above the flex row, so it never
		     offsets the sticky h-svh sidebar's footer or adds a page scrollbar. -->
		{#if showNav}
			<AppChromeTop />
		{/if}
		{@render children()}
	</div>
</div>
{#if !sidebar && showNav}
	<NavPill suppressed={overlay.open} tucked={navTuck.tucked} keyboardOpen={keyboard.open} />
{/if}
