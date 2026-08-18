<script lang="ts">
	// A small, cross-device "what's this?" affordance: an info icon that reveals a
	// short explanation. It's a Popover (not a Tooltip) on purpose: a Popover opens on
	// tap, so it works on phones and tablets where hover does not exist. bits-ui's own
	// `openOnHover` layers mouse hover on top of that (it skips touch via isTouch, keeps
	// a grace area so the cursor can travel into the content, and guards the click so a
	// hover-opened popover is not dismissed by clicking it), and the trigger is a real
	// button so keyboard users toggle it with Enter/Space. One affordance, every input
	// device. The content is portaled, so it escapes any modal/overflow clip.
	import { Info } from '@lucide/svelte';
	import * as Popover from '$lib/components/ui/popover/index.js';
	import { cn } from '$lib/utils.js';
	import type { Component, Snippet } from 'svelte';

	let {
		text,
		label = 'More information',
		side = 'top',
		align = 'center',
		icon = Info,
		class: className,
		children
	}: {
		/** The explanation, when you don't need custom markup. */
		text?: string;
		/** Accessible name for the icon button. */
		label?: string;
		side?: 'top' | 'right' | 'bottom' | 'left';
		align?: 'start' | 'center' | 'end';
		/** The glyph on the trigger. Defaults to the info `i`, but any icon that
		 *  IS the subject works — the day timeline hands it a weather icon, so the
		 *  affordance shows what it is about before you press it. */
		icon?: Component;
		class?: string;
		/** Rich body; falls back to `text` when omitted. */
		children?: Snippet;
	} = $props();

	const Icon = $derived(icon);
</script>

<Popover.Root>
	<Popover.Trigger
		type="button"
		aria-label={label}
		openOnHover
		openDelay={200}
		closeDelay={150}
		class={cn(
			'inline-flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-mark',
			className
		)}
	>
		<Icon class="size-3.5" />
	</Popover.Trigger>
	<Popover.Content
		{side}
		{align}
		onOpenAutoFocus={(e) => e.preventDefault()}
		class="w-64 text-xs leading-relaxed text-muted-foreground"
	>
		{#if children}{@render children()}{:else}{text}{/if}
	</Popover.Content>
</Popover.Root>
