<script lang="ts">
	import type { Snippet } from 'svelte';
	import { cn } from '$lib/utils.js';

	// The one shared list-row anatomy used across the app: a leading
	// icon/avatar, title + subtitle, trailing actions — `flex items-center
	// gap-3 rounded-xl border p-3`. Give it `href` or `onclick` and it becomes
	// a real link/button with hover, focus-visible ring, and pressed states
	// for free; leave both off for a static row whose trailing actions carry
	// the interactivity.
	let {
		title,
		subtitle,
		href,
		onclick,
		leading,
		trailing,
		class: className
	}: {
		title: string;
		subtitle?: string;
		/** Renders the row as an anchor. */
		href?: string;
		/** Renders the row as a button (ignored when `href` is set). */
		onclick?: () => void;
		/** Leading icon/avatar snippet. */
		leading?: Snippet;
		/** Trailing actions snippet. */
		trailing?: Snippet;
		class?: string;
	} = $props();

	const interactive = $derived(!!href || !!onclick);
</script>

<svelte:element
	this={href ? 'a' : onclick ? 'button' : 'div'}
	{href}
	type={!href && onclick ? 'button' : undefined}
	{onclick}
	class={cn(
		'flex w-full items-center gap-3 rounded-xl border p-3 text-left',
		interactive &&
			'cursor-pointer transition-[background-color,transform] hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:scale-[0.99]',
		className
	)}
>
	{#if leading}
		<div class="shrink-0">{@render leading()}</div>
	{/if}
	<div class="min-w-0 flex-1">
		<p class="truncate text-sm font-medium">{title}</p>
		{#if subtitle}
			<p class="truncate text-xs text-muted-foreground">{subtitle}</p>
		{/if}
	</div>
	{#if trailing}
		<div class="flex shrink-0 items-center gap-1">{@render trailing()}</div>
	{/if}
</svelte:element>
