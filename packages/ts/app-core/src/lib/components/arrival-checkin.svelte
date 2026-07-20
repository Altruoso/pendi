<script lang="ts">
	// The arrival check-in prompt — one quiet card at the top of Today when
	// Pendi thinks (or wonders whether) the user made it to a placed block.
	// Verified: warm and confident. Unverified: honest — the sensor couldn't
	// tell, so it just asks. "Not now" dismisses silently and never re-asks
	// about that block today; `fail` is never offered here.
	import { MapPin, LoaderCircle } from '@lucide/svelte';
	import { Button } from '@pendi/ui/button';
	import { arrival } from '$lib/arrival.svelte.js';

	const p = $derived(arrival.pending);
</script>

{#if arrival.checking}
	<div
		class="mb-4 flex items-center gap-2.5 rounded-xl border border-dashed px-3.5 py-3 text-sm text-muted-foreground"
	>
		<LoaderCircle class="size-4 shrink-0 animate-spin" />
		Checking where you are…
	</div>
{:else if p}
	<div class="mb-4 space-y-2.5 rounded-xl border bg-card px-3.5 py-3">
		<div class="flex items-start gap-2.5">
			<span
				class="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10"
			>
				<MapPin class="size-4 text-primary" />
			</span>
			<div class="min-w-0 space-y-0.5">
				{#if p.verified}
					<p class="text-sm font-medium">Looks like you made it 🎉</p>
					<p class="text-sm text-muted-foreground">
						You're at {p.place.label} during “{p.block.title}” — mark it done?
					</p>
				{:else}
					<p class="text-sm font-medium">Were you at {p.place.label}?</p>
					<p class="text-sm text-muted-foreground">
						Hard to tell from in here — if “{p.block.title}” happened, check it off.
					</p>
				{/if}
			</div>
		</div>
		<div class="flex justify-end gap-2">
			<Button variant="ghost" size="sm" onclick={() => arrival.dismiss()}>Not now</Button>
			<Button size="sm" onclick={() => void arrival.confirm()}>
				{p.verified ? 'Mark it done' : 'I made it'}
			</Button>
		</div>
	</div>
{/if}
