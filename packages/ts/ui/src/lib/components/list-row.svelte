<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAnchorAttributes } from 'svelte/elements';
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
		wrap = false,
		class: className,
		...rest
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
		/**
		 * Let the title and subtitle wrap instead of truncating. Dense lists
		 * (conversations, members) want the default truncation; a descriptive row
		 * whose subtitle is a whole sentence wants to keep the sentence.
		 */
		wrap?: boolean;
		class?: string;
	} & Omit<HTMLAnchorAttributes, 'href' | 'onclick' | 'class' | 'title'> = $props();

	const interactive = $derived(!!href || !!onclick);
	const clamp = $derived(wrap ? '' : 'truncate');
</script>

<svelte:element
	this={href ? 'a' : onclick ? 'button' : 'div'}
	{...rest}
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
		<span class="shrink-0">{@render leading()}</span>
	{/if}
	<!-- `span`, not `p`: the row renders as a `button`/`a` when interactive, and
	     those only accept phrasing content. `block` keeps it looking like a `p`. -->
	<span class="min-w-0 flex-1">
		<span class={cn('block text-sm font-medium', clamp)}>{title}</span>
		{#if subtitle}
			<span class={cn('block text-xs text-muted-foreground', clamp)}>{subtitle}</span>
		{/if}
	</span>
	{#if trailing}
		<span class="flex shrink-0 items-center gap-1">{@render trailing()}</span>
	{/if}
</svelte:element>
