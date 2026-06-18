<script lang="ts">
	// The Circle tab merged into the unified Chat tab — keep this route so old
	// links/bookmarks (and the email invite landing) don't 404; bounce to /chat.
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	onMount(() => void goto(resolve('/chat'), { replaceState: true }));
</script>
