<script lang="ts">
	// The landing page the mobile Tree Studio handoff returns to (in the SYSTEM
	// browser) instead of the full dashboard. The studio bakes but stays API-free,
	// so SOMETHING in the browser must upload the tree — that happens here — and
	// then we hand control straight back to the native app via a `pendi://` deep
	// link. Kept deliberately minimal: no dashboard, just "saved → back to Pendi".
	import { onMount } from 'svelte';
	import { Sprout } from '@lucide/svelte';
	import { Button } from '@pendi/ui/button';
	import { consumePendingTree } from '$lib/tree-studio.js';

	let itemId = $state<string | null>(null);
	let phase = $state<'saving' | 'ready' | 'nothing'>('saving');

	const returnHref = (id: string) => `pendi://tree/planted?item=${encodeURIComponent(id)}`;

	onMount(async () => {
		const saved = await consumePendingTree().catch(() => null);
		if (!saved) {
			phase = 'nothing';
			return;
		}
		itemId = saved.item.id;
		phase = 'ready';
		// Best-effort automatic return. Custom-scheme navigation is gesture-gated on
		// most mobile browsers, so the button below is the reliable path.
		try {
			location.href = returnHref(saved.item.id);
		} catch {
			/* the button covers it */
		}
	});
</script>

<div class="flex min-h-svh flex-col items-center justify-center gap-6 p-8 text-center">
	<div class="bg-primary/10 text-primary flex size-16 items-center justify-center rounded-full">
		<Sprout class="size-8" />
	</div>
	{#if phase === 'saving'}
		<div class="space-y-1">
			<p class="text-lg font-medium">Saving your tree…</p>
			<p class="text-muted-foreground text-sm">One moment.</p>
		</div>
	{:else if phase === 'ready' && itemId}
		<div class="space-y-1">
			<p class="text-lg font-medium">Your tree is ready.</p>
			<p class="text-muted-foreground text-sm">Head back to Pendi to see it planted.</p>
		</div>
		<Button href={returnHref(itemId)} size="lg">Return to Pendi</Button>
	{:else}
		<div class="space-y-1">
			<p class="text-lg font-medium">Nothing to bring back.</p>
			<p class="text-muted-foreground text-sm">You can close this tab.</p>
		</div>
	{/if}
</div>
