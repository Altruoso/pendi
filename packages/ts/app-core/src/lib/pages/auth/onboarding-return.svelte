<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { Sparkles } from '@lucide/svelte';
	import { auth } from '$lib/auth.svelte.js';
	import { subscription } from '$lib/subscription.svelte.js';

	// The Dodo hosted-checkout return landing (`/onboarding/return`). We pull the
	// fresh entitlement rather than wait for the webhook, then continue into the
	// app. Any state that lands later reconciles via the `subscription.changed`
	// SSE — the client never trusts a value it wasn't told to re-read.
	onMount(async () => {
		await auth.restore();
		try {
			await subscription.hydrate();
		} catch {
			// Never trap the return on a blip — the app's own gates re-check state.
		}
		await goto(resolve('/'));
	});
</script>

<main class="flex min-h-[60vh] flex-col items-center justify-center px-5 text-center">
	<div class="flex size-12 items-center justify-center rounded-full bg-primary/10">
		<Sparkles class="size-6 animate-pulse text-primary" />
	</div>
	<h1 class="mt-4 font-display text-2xl font-semibold tracking-tight">Finishing up…</h1>
	<p class="mt-2 max-w-sm text-sm text-muted-foreground">
		Setting up Pendi AI for you. This only takes a moment.
	</p>
</main>
