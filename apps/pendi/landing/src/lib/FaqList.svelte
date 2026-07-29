<script lang="ts">
	/**
	 * FAQ renderer.
	 *
	 * Both modes keep the answer text in the served HTML. `<details>` hides it
	 * visually but not from the document, which is the condition for it to count
	 * as page content; a JS-built accordion that injects the answer on click
	 * would not be, and is the usual way sites lose credit for an FAQ they wrote.
	 *
	 * `collapsible` is off on /faq, where the answers are the point of the page,
	 * and on wherever the list is a secondary section.
	 */
	import type { FaqItem } from '$lib/content/faq';

	let { items, collapsible = true }: { items: FaqItem[]; collapsible?: boolean } = $props();
</script>

<div class="divide-y divide-border border-y border-border">
	{#each items as f (f.q)}
		{#if collapsible}
			<details class="group">
				<summary
					class="flex cursor-pointer list-none items-center justify-between gap-4 py-4 font-medium transition-colors hover:text-primary-strong"
				>
					<h3 class="text-base">{f.q}</h3>
					<span
						class="shrink-0 text-muted-foreground transition-transform group-open:rotate-45"
						aria-hidden="true">+</span
					>
				</summary>
				<p class="pb-5 text-sm leading-relaxed text-muted-foreground">{f.a}</p>
			</details>
		{:else}
			<div class="py-5">
				<h3 class="font-medium">{f.q}</h3>
				<p class="mt-2 text-sm leading-relaxed text-muted-foreground">{f.a}</p>
			</div>
		{/if}
	{/each}
</div>

<style>
	/* Safari still paints a disclosure triangle without this. */
	summary::-webkit-details-marker {
		display: none;
	}
</style>
