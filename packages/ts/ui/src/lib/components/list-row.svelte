<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAnchorAttributes, HTMLButtonAttributes } from 'svelte/elements';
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
		// `disabled` is picked in explicitly: the anchor attributes cover aria/data
		// and a link's target/rel, but a row rendered as a button is the one case
		// that needs to be switchable off, and they don't declare it.
	} & Omit<HTMLAnchorAttributes, 'href' | 'onclick' | 'class' | 'title' | 'children'> &
		Pick<HTMLButtonAttributes, 'disabled'> = $props();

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
		// `border-color` is in the transition list because call sites tint the
		// border on hover; without it the border snaps while the background fades.
		interactive &&
			'cursor-pointer transition-[background-color,border-color,transform] hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:scale-[0.99] disabled:pointer-events-none disabled:opacity-60 motion-reduce:transition-none motion-reduce:active:scale-100',
		className
	)}
>
	{#if leading}
		<span class="shrink-0">{@render leading()}</span>
	{/if}
	<!-- `span`, not `p`: the row renders as a `button`/`a` when interactive, so the
	     text it owns stays phrasing content. `block` keeps it looking like a `p`.
	     (What a call site puts in `leading`/`trailing` is its own business.) -->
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
