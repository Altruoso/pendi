<script lang="ts">
	import '../app.css';
	import SiteHeader from '$lib/SiteHeader.svelte';
	import SiteFooter from '$lib/SiteFooter.svelte';

	/**
	 * The display font, preloaded.
	 *
	 * Without this the font sits three hops deep in the critical path: the
	 * document has to arrive, then the stylesheet, then the browser parses the
	 * @font-face and only then discovers the file. Preloading starts the fetch
	 * alongside the stylesheet instead of after it, which is what shortens the
	 * chain rather than just reordering it.
	 *
	 * Imported through Vite rather than hardcoded in app.html because the emitted
	 * filename is content-hashed. A hand-written path would preload a URL that no
	 * longer exists after the next build, which is worse than not preloading: the
	 * browser fetches a 404 AND still fetches the real font.
	 *
	 * Only the latin subset. `index.css` declares latin, latin-ext and vietnamese,
	 * but unicode-range means an English page never requests the other two, and
	 * preloading a font the page will not use is a wasted connection.
	 */
	import frauncesLatin from '@fontsource-variable/fraunces/files/fraunces-latin-wght-normal.woff2?url';

	let { children } = $props();
</script>

<svelte:head>
	<!-- crossorigin is required even same-origin: fonts are fetched in CORS mode,
	     and a preload without it is treated as a different request, so the file
	     gets downloaded twice. -->
	<link rel="preload" as="font" type="font/woff2" href={frauncesLatin} crossorigin="anonymous" />
</svelte:head>

<SiteHeader />
{@render children()}
<SiteFooter />
