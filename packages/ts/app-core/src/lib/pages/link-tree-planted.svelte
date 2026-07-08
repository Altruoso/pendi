<script lang="ts">
	// Browser fallback for the tree App Link (https://app.pendi.io/link/tree/planted).
	// Reached ONLY when the verified Android App Link did not intercept — dev tunnels,
	// self-hosted, desktop, or an unverified/iOS device. The tree is already saved
	// (its id rides in the URL, uploaded on /tree-return), so we just hand back to the
	// app via the pendi:// custom scheme, exactly as before App Links existed.
	import { onMount } from 'svelte';
	import { Sprout } from '@lucide/svelte';
	import { Button } from '@pendi/ui/button';

	let itemId = $state<string | null>(null);

	const pendiHref = (id: string) => `pendi://tree/planted?item=${encodeURIComponent(id)}`;

	onMount(() => {
		const id = new URLSearchParams(location.search).get('item');
		if (!id) return;
		itemId = id;
		// Best-effort auto-return; custom-scheme navigation is gesture-gated, so the
		// button below is the reliable path.
		try {
			location.href = pendiHref(id);
		} catch {
			/* the button covers it */
		}
	});
</script>

<div class="flex min-h-svh flex-col items-center justify-center gap-6 p-8 text-center">
	<div class="bg-primary/10 text-primary flex size-16 items-center justify-center rounded-full">
		<Sprout class="size-8" />
	</div>
	{#if itemId}
		<div class="space-y-1">
			<p class="text-lg font-medium">Your tree is ready.</p>
			<p class="text-muted-foreground text-sm">Head back to Pendi to see it planted.</p>
		</div>
		<Button href={pendiHref(itemId)} size="lg">Return to Pendi</Button>
	{:else}
		<div class="space-y-1">
			<p class="text-lg font-medium">Nothing to bring back.</p>
			<p class="text-muted-foreground text-sm">You can close this tab.</p>
		</div>
	{/if}
</div>
