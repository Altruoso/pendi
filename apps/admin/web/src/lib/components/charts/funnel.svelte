<script lang="ts">
	import type { Slice } from '$lib/types';

	let { data }: { data: Slice[] } = $props();

	const max = $derived(Math.max(1, data[0]?.value ?? 1));
</script>

<div class="space-y-2">
	{#each data as d, i (d.label)}
		{@const w = Math.max(2, (d.value / max) * 100)}
		{@const pct = Math.round((d.value / max) * 100)}
		<div>
			<div class="mb-0.5 flex items-baseline justify-between text-sm">
				<span>{d.label}</span>
				<span class="text-muted-foreground tabular-nums">
					{d.value.toLocaleString()}{i > 0 ? ` · ${pct}%` : ''}
				</span>
			</div>
			<div class="h-6 overflow-hidden rounded-md bg-muted">
				<div class="h-full rounded-md bg-primary/80 transition-all" style="width: {w}%"></div>
			</div>
		</div>
	{/each}
</div>
