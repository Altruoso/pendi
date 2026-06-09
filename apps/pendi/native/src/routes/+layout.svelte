<script lang="ts">
	// Self-hosted fonts are bundled via layout.css (@fontsource) so they render
	// identically and offline in the Tauri shell. See DESIGN.md.
	import './layout.css';
	import favicon from '$lib/assets/favicon.svg';

	let { children } = $props();
</script>

<svelte:head><link rel="icon" href={favicon} /></svelte:head>
{@render children()}
