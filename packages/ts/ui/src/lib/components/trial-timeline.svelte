<script lang="ts">
	import type { Component } from 'svelte';

	// A vertical milestone rail (icon chip + hairline connector) for "how your
	// free trial works" disclosures: what unlocks now, the reminder promise, and
	// exactly when and what is charged. Purely presentational — every step
	// arrives fully formatted by the caller, so no billing, date, or store
	// logic ever lives in here.
	let {
		heading,
		steps
	}: {
		/** Optional line above the rail (e.g. "How your free trial works"). */
		heading?: string;
		/** The milestones, top to bottom, each fully formatted by the caller. */
		steps: { icon?: Component; title: string; description: string }[];
	} = $props();
</script>

<div class="text-left">
	{#if heading}
		<p class="text-sm font-medium">{heading}</p>
	{/if}
	<ol class={heading ? 'mt-4' : ''}>
		{#each steps as s, i (s.title)}
			{@const Icon = s.icon}
			<li class="flex gap-3.5">
				<div class="flex flex-col items-center">
					<span
						class="bg-primary/10 text-primary-mark flex size-9 shrink-0 items-center justify-center rounded-full"
					>
						{#if Icon}
							<Icon class="size-4.5" />
						{:else}
							<span class="bg-primary-mark size-1.5 rounded-full" aria-hidden="true"></span>
						{/if}
					</span>
					{#if i < steps.length - 1}
						<span class="bg-border my-1 w-px flex-1" aria-hidden="true"></span>
					{/if}
				</div>
				<div class="pt-1.5 {i < steps.length - 1 ? 'pb-5' : ''}">
					<p class="text-sm leading-none font-medium">{s.title}</p>
					<p class="text-muted-foreground mt-1.5 text-sm">{s.description}</p>
				</div>
			</li>
		{/each}
	</ol>
</div>
