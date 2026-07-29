<script lang="ts">
	/**
	 * Every page's <head>, in one place.
	 *
	 * The landing previously set five tags by hand on the home page and nothing
	 * anywhere else. Centralising it means a new route cannot ship without a
	 * canonical, an og:image or a robots directive, which is exactly the class of
	 * omission that leaves a page indexed but unpresentable.
	 *
	 * `max-image-preview:large` and `max-snippet:-1` are opt-ins, not defaults:
	 * without them Google may render a thumbnail-sized image and a clipped
	 * snippet, which is a smaller, less clickable result for the same rank.
	 */
	import { abs, ORIGIN } from '$lib/site';
	import { jsonLd } from './schema';

	let {
		title,
		description,
		path,
		/** Site-relative path to the social card. Absolute-ised here. */
		image = '/og.png',
		imageAlt = 'Pendi, an AI day planner that places your whole day against a circadian energy model',
		/** og:title, when the SERP title and the social title should differ. */
		socialTitle = title,
		type = 'website',
		/** JSON-LD nodes for this page, merged into one @graph. */
		nodes = []
	}: {
		title: string;
		description: string;
		path: string;
		image?: string;
		imageAlt?: string;
		socialTitle?: string;
		type?: string;
		nodes?: Record<string, unknown>[];
	} = $props();

	const url = $derived(abs(path));
	const imageUrl = $derived(image.startsWith('http') ? image : `${ORIGIN}${image}`);
	const graph = $derived(nodes.length ? jsonLd(nodes) : '');
</script>

<svelte:head>
	<title>{title}</title>
	<meta name="description" content={description} />
	<link rel="canonical" href={url} />

	<meta
		name="robots"
		content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1"
	/>
	<meta
		name="googlebot"
		content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1"
	/>

	<!-- One language today. Stating x-default anyway means adding a locale later
	     is a new alternate rather than a change to how the page identifies. -->
	<link rel="alternate" hreflang="en" href={url} />
	<link rel="alternate" hreflang="x-default" href={url} />

	<meta property="og:site_name" content="Pendi" />
	<meta property="og:type" content={type} />
	<meta property="og:title" content={socialTitle} />
	<meta property="og:description" content={description} />
	<meta property="og:url" content={url} />
	<meta property="og:locale" content="en_US" />
	<meta property="og:image" content={imageUrl} />
	<meta property="og:image:type" content="image/png" />
	<meta property="og:image:width" content="1200" />
	<meta property="og:image:height" content="630" />
	<meta property="og:image:alt" content={imageAlt} />

	<meta name="twitter:card" content="summary_large_image" />
	<meta name="twitter:title" content={socialTitle} />
	<meta name="twitter:description" content={description} />
	<meta name="twitter:image" content={imageUrl} />
	<meta name="twitter:image:alt" content={imageAlt} />

	{#if graph}
		{@html `<script type="application/ld+json">${graph}<\/script>`}
	{/if}
</svelte:head>
