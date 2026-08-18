<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { Icon as LucideIcon } from '@lucide/svelte';
	import { cn } from '$lib/utils.js';

	// The one shared way a section opens, across Today and Life: an optional icon,
	// a display-serif title, and one warm muted subtitle — with an optional
	// trailing actions slot (an "Adjust" / "Add" button). Keeping this single
	// vocabulary is what gives every surface the same visual hierarchy.
	let {
		icon: Icon,
		title,
		subtitle,
		level = 2,
		actions,
		class: className
	}: {
		icon?: typeof LucideIcon;
		title: string;
		subtitle?: string;
		/** Heading level for a11y/nesting; visual size is constant. */
		level?: 2 | 3;
		actions?: Snippet;
		class?: string;
	} = $props();
</script>

<div class={cn('flex items-start justify-between gap-3', className)}>
	<div class="min-w-0 space-y-0.5">
		{#if level === 3}
			<h3 class="flex items-center gap-2 font-display text-base font-semibold tracking-tight">
				{#if Icon}<Icon class="size-4 shrink-0 text-primary-mark" />{/if}
				{title}
			</h3>
		{:else}
			<h2 class="flex items-center gap-2 font-display text-lg font-semibold tracking-tight">
				{#if Icon}<Icon class="size-5 shrink-0 text-primary-mark" />{/if}
				{title}
			</h2>
		{/if}
		{#if subtitle}
			<p class="text-sm text-muted-foreground">{subtitle}</p>
		{/if}
	</div>
	{#if actions}
		<div class="shrink-0">{@render actions()}</div>
	{/if}
</div>
