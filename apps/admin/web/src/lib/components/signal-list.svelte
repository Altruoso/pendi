<script lang="ts">
	import { TriangleAlert, ChevronRight } from '@lucide/svelte';

	export interface SignalItem {
		label: string;
		count: number;
		href?: string;
		severity?: 'info' | 'warning';
	}

	let { items, title = 'Needs attention' }: { items: SignalItem[]; title?: string } = $props();

	const active = $derived(items.filter((i) => i.count > 0));
</script>

<div class="rounded-xl bg-card ring-1 ring-border">
	<div class="flex items-center gap-2 border-b px-4 py-3">
		<TriangleAlert class="size-4 text-primary" />
		<h3 class="text-sm font-semibold">{title}</h3>
	</div>
	{#if active.length === 0}
		<p class="px-4 py-6 text-center text-sm text-muted-foreground">All clear — nothing flagged.</p>
	{:else}
		<ul class="divide-y">
			{#each active as item (item.label)}
				<li>
					<svelte:element
						this={item.href ? 'a' : 'div'}
						href={item.href}
						class="flex items-center justify-between px-4 py-2.5 text-sm {item.href
							? 'hover:bg-muted/40'
							: ''}"
					>
						<span class="flex items-center gap-2">
							<span
								class="size-2 rounded-full {item.severity === 'warning'
									? 'bg-destructive'
									: 'bg-primary/60'}"
							></span>
							{item.label}
						</span>
						<span class="flex items-center gap-1">
							<span class="font-semibold tabular-nums">{item.count.toLocaleString()}</span>
							{#if item.href}<ChevronRight class="size-4 text-muted-foreground" />{/if}
						</span>
					</svelte:element>
				</li>
			{/each}
		</ul>
	{/if}
</div>
