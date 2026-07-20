<script module lang="ts">
	export type NoticeVariant = 'neutral' | 'warning' | 'success' | 'destructive';
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';
	import {
		CircleCheck,
		Info,
		OctagonAlert,
		TriangleAlert,
		type Icon as LucideIcon
	} from '@lucide/svelte';
	import { cn } from '$lib/utils.js';

	// The one shared callout: an icon beside a tinted, softly bordered body.
	// Calm by design — it informs ("heads up", "all set"), never alarms; the
	// tint comes from the semantic status tokens so every theme stays AA.
	let {
		variant = 'neutral',
		icon,
		title,
		class: className,
		actions,
		children
	}: {
		variant?: NoticeVariant;
		/** Override the variant's default lucide icon. */
		icon?: typeof LucideIcon;
		/** Optional bold first line, tinted with the variant. */
		title?: string;
		class?: string;
		/**
		 * Optional trailing action (usually one Button). Sits beside the body on
		 * `sm` and up, below it on phones. Put an action INSIDE `children` instead
		 * when it should always follow the text.
		 */
		actions?: Snippet;
		children?: Snippet;
	} = $props();

	// Static strings so Tailwind keeps them.
	const SURFACE: Record<NoticeVariant, string> = {
		neutral: 'border-border bg-muted/40',
		warning: 'border-warning/30 bg-warning/5',
		success: 'border-success/30 bg-success/5',
		destructive: 'border-destructive/30 bg-destructive/5'
	};
	const TINT: Record<NoticeVariant, string> = {
		neutral: 'text-muted-foreground',
		warning: 'text-warning',
		success: 'text-success',
		destructive: 'text-destructive'
	};
	const DEFAULT_ICON: Record<NoticeVariant, typeof LucideIcon> = {
		neutral: Info,
		warning: TriangleAlert,
		success: CircleCheck,
		destructive: OctagonAlert
	};

	const IconGlyph = $derived(icon ?? DEFAULT_ICON[variant]);
</script>

{#snippet body()}
	{#if title}
		<p class={cn('font-medium', variant === 'neutral' ? 'text-foreground' : TINT[variant])}>
			{title}
		</p>
	{/if}
	{@render children?.()}
{/snippet}

<div class={cn('flex items-start gap-3 rounded-xl border p-3', SURFACE[variant], className)}>
	<IconGlyph class={cn('mt-0.5 size-5 shrink-0', TINT[variant])} />
	{#if actions}
		<div class="flex min-w-0 flex-1 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
			<div class="min-w-0 space-y-2 text-sm">{@render body()}</div>
			<div class="shrink-0">{@render actions()}</div>
		</div>
	{:else}
		<div class="min-w-0 flex-1 space-y-2 text-sm">{@render body()}</div>
	{/if}
</div>
