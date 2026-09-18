<script lang="ts">
	import { resolve } from '$app/paths';
	import { toast } from 'svelte-sonner';
	import { runtime } from '$lib/runtime.js';

	let { platform }: { platform?: 'ios' | 'android' } = $props();
	async function openTerms(event: MouseEvent) {
		const openExternal = runtime.openExternal();
		if (!openExternal) return;
		event.preventDefault();
		const url = (event.currentTarget as HTMLAnchorElement).href;
		try {
			await openExternal(url);
		} catch {
			toast.error("Couldn't open the terms. Try again.");
		}
	}
</script>

<div class="text-center text-xs text-muted-foreground">
	<p>Renews automatically until canceled.</p>
	<nav aria-label="Subscription terms" class="flex flex-wrap items-center justify-center gap-x-5">
		{#if platform === 'ios'}
			<a
				href="https://www.apple.com/legal/internet-services/itunes/dev/stdeula/"
				onclick={openTerms}
				class="inline-flex min-h-11 items-center underline underline-offset-4 hover:text-foreground"
			>
				Terms of Use (EULA)
			</a>
		{:else}
			<a
				href={resolve('/terms')}
				class="inline-flex min-h-11 items-center underline underline-offset-4 hover:text-foreground"
			>
				Terms of Use
			</a>
		{/if}
		<a
			href={resolve('/privacy')}
			class="inline-flex min-h-11 items-center underline underline-offset-4 hover:text-foreground"
		>
			Privacy Policy
		</a>
	</nav>
</div>
