<script lang="ts">
	/**
	 * The worked example on a /compare page: the chain of inferences the engine
	 * runs, in order, with the actual arithmetic, then what lands on the timeline
	 * and why the other product cannot reach the same answer.
	 *
	 * It is an ordered list because the order is load-bearing. Step 4 is only
	 * meaningful given step 2, and rendering it as a feature grid would lose the
	 * one property that makes it convincing: that it is a derivation.
	 */
	import type { Rival } from '$lib/content/compare';

	let { inference, rivalName }: { inference: Rival['inference']; rivalName: string } = $props();
</script>

<div class="rounded-2xl border border-primary/30 bg-card p-6 sm:p-8">
	<h2 class="font-display text-2xl font-semibold tracking-tight">{inference.title}</h2>
	<p class="mt-3 max-w-2xl leading-relaxed text-muted-foreground">{inference.given}</p>

	<ol class="mt-8 space-y-6">
		{#each inference.steps as s, i (s.label)}
			<li class="flex gap-4">
				<span
					class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary-soft font-display text-sm font-semibold text-primary-strong"
					aria-hidden="true"
				>
					{i + 1}
				</span>
				<div class="min-w-0">
					<h3 class="font-medium">{s.label}</h3>
					<p class="mt-1.5 text-sm leading-relaxed text-muted-foreground">{s.detail}</p>
				</div>
			</li>
		{/each}
	</ol>

	<div class="mt-8 grid gap-4 border-t border-border pt-6 sm:grid-cols-2">
		<div>
			<p class="text-xs font-medium tracking-wide text-primary-strong uppercase">What lands</p>
			<p class="mt-2 text-sm leading-relaxed">{inference.result}</p>
		</div>
		<div>
			<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
				Why {rivalName} cannot get there
			</p>
			<p class="mt-2 text-sm leading-relaxed text-muted-foreground">{inference.gap}</p>
		</div>
	</div>
</div>
