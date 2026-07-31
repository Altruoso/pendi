<script lang="ts">
	// Dev-gallery shell. Not published (src/routes is outside the package `files`).
	import './gallery.css';
	import type { Snippet } from 'svelte';

	let { children }: { children: Snippet } = $props();
</script>

{@render children()}
