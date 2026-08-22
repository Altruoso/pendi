<script lang="ts">
	// The Pendi AI chat lives in the Life tab; this route is a redirect, so old
	// notifications and bookmarks still land, carrying any `?draft=` prefill.
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { withSearch } from '$lib/resolve.js';

	onMount(() => {
		const draft = page.url.searchParams.get('draft');
		void goto(
			draft
				? withSearch(resolve('/life'), `?draft=${encodeURIComponent(draft)}`)
				: resolve('/life'),
			{ replaceState: true }
		);
	});
</script>
