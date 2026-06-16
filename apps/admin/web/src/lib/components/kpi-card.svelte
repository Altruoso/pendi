<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		label,
		value,
		sub,
		href,
		icon
	}: {
		label: string;
		value: string | number;
		sub?: string;
		href?: string;
		icon?: Snippet;
	} = $props();

	const display = $derived(typeof value === 'number' ? value.toLocaleString() : value);
</script>

<svelte:element
	this={href ? 'a' : 'div'}
	{href}
	class="block rounded-xl bg-card p-4 ring-1 ring-border transition-colors {href
		? 'hover:bg-muted/40'
		: ''}"
>
	<div class="flex items-center justify-between">
		<p class="text-xs font-medium text-muted-foreground">{label}</p>
		{#if icon}<span class="text-muted-foreground">{@render icon()}</span>{/if}
	</div>
	<p class="mt-1 text-2xl font-semibold tabular-nums">{display}</p>
	{#if sub}<p class="mt-0.5 text-xs text-muted-foreground">{sub}</p>{/if}
</svelte:element>
