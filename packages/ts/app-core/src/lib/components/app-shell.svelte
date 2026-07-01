<script lang="ts">
	// The adaptive web shell. Defaults to the current chrome (centered pages +
	// bottom NavPill) — a no-op unless the active dashboard is a wide type
	// (tablet/desktop) AND the viewport is wide enough, in which case it switches
	// to a sidebar nav + full-bleed content. Native never imports this (it keeps
	// its UITabBar), so the desktop shell is web-only by construction.
	import { type Snippet } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { dashboards, KNOWN_TYPES } from '@pendi/widgets';
	import NavPill from './nav-pill.svelte';
	import AppSidebar from './app-sidebar.svelte';
	import { overlay } from '@pendi/ui/overlay';

	let { children, showNav = true }: { children: Snippet; showNav?: boolean } = $props();

	// Init synchronously in the script body (the web shell is client-only) so the
	// very first paint already knows the active dashboard's type — no flash from
	// the centered/bottom-nav default to the sidebar chrome.
	dashboards.init(KNOWN_TYPES);

	// A viewport floor: a "desktop" dashboard chosen on a phone still falls back to
	// the bottom pill so it stays usable (the type is a preference, not a footgun).
	const wide = new MediaQuery('(min-width: 768px)');
	const type = $derived(dashboards.active.type);
	const sidebar = $derived(showNav && wide.current && (type === 'desktop' || type === 'tablet'));
</script>

{#if sidebar}
	<div class="flex min-h-svh">
		<AppSidebar />
		<div class="min-w-0 flex-1">
			{@render children()}
		</div>
	</div>
{:else}
	{@render children()}
	{#if showNav}
		<NavPill suppressed={overlay.open} />
	{/if}
{/if}
