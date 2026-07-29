<script lang="ts">
	import '../app.css';
	import SiteHeader from '$lib/SiteHeader.svelte';
	import SiteFooter from '$lib/SiteFooter.svelte';

	let { children } = $props();
</script>

<SiteHeader />
{@render children()}
<SiteFooter />
