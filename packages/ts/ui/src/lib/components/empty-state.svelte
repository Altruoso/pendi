<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { Icon as LucideIcon } from '@lucide/svelte';
	import { cn } from '$lib/utils.js';

	// The one warm way a surface says "nothing here yet": a dashed border, an
	// optional icon, one inviting line, and a single CTA. Empty states invite;
	// they don't apologize (DESIGN.md).
	let {
		icon: Icon,
		title,
		description,
		class: className,
		children
	}: {
		icon?: typeof LucideIcon;
		/** One warm line, e.g. "No conversations yet". */
		title: string;
		/** Optional quieter second line. */
		description?: string;
		class?: string;
		/** The single CTA (usually one Button). */
		children?: Snippet;
	} = $props();
</script>

<div class={cn('rounded-xl border border-dashed p-6 text-center', className)}>
	{#if Icon}
		<Icon class="mx-auto mb-2 size-6 text-muted-foreground" />
	{/if}
	<p class="text-sm font-medium">{title}</p>
	{#if description}
		<p class="mt-1 text-xs text-muted-foreground">{description}</p>
	{/if}
	{#if children}
		<div class="mt-4 flex justify-center">{@render children()}</div>
	{/if}
</div>
