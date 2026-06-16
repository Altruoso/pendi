<script lang="ts">
	import type { Slice } from '$lib/types';

	let { data, label = '' }: { data: Slice[]; label?: string } = $props();

	const max = $derived(Math.max(1, ...data.map((d) => d.value)));
</script>

<div>
	{#if label}<p class="mb-2 text-xs font-medium text-muted-foreground">{label}</p>{/if}
	<div class="space-y-1.5">
		{#each data as d (d.label)}
			<div class="flex items-center gap-2 text-sm">
				<span class="w-8 shrink-0 text-right text-xs text-muted-foreground">{d.label}</span>
				<div class="h-4 flex-1 overflow-hidden rounded bg-muted">
					<div class="h-full rounded bg-primary/70" style="width: {(d.value / max) * 100}%"></div>
				</div>
				<span class="w-10 shrink-0 text-right text-xs tabular-nums">{d.value.toLocaleString()}</span
				>
			</div>
		{/each}
		{#if data.length === 0}<p class="text-xs text-muted-foreground">No data</p>{/if}
	</div>
</div>
