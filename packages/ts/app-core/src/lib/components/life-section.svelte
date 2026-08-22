<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { Icon as LucideIcon } from '@lucide/svelte';
	import { ChevronDown } from '@lucide/svelte';
	import * as Collapsible from '@pendi/ui/collapsible';

	// A Life-tab section that opens collapsed. The header keeps the SectionHeader
	// vocabulary but doubles as the collapse trigger, and the actions slot stays
	// reachable without expanding, so the page never opens on a wall.
	let {
		icon: Icon,
		title,
		subtitle,
		summary,
		count,
		open = $bindable(false),
		actions,
		children
	}: {
		icon?: typeof LucideIcon;
		title: string;
		subtitle?: string;
		/** One glanceable line under the header while collapsed; omit for none. */
		summary?: string;
		count?: number;
		open?: boolean;
		actions?: Snippet;
		children: Snippet;
	} = $props();
</script>

<Collapsible.Root bind:open class="border-b border-border/60 pb-3">
	<div class="flex items-center justify-between gap-3 py-1">
		<Collapsible.Trigger class="flex min-w-0 flex-1 items-center gap-2 text-left">
			<ChevronDown
				class="size-4 shrink-0 text-muted-foreground transition-transform duration-200 {open
					? ''
					: '-rotate-90'}"
			/>
			{#if Icon}<Icon class="size-5 shrink-0 text-primary" />{/if}
			<span class="truncate font-display text-lg font-semibold tracking-tight">{title}</span>
			{#if count != null}
				<span
					class="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-xs font-medium tabular-nums text-muted-foreground"
				>
					{count}
				</span>
			{/if}
		</Collapsible.Trigger>
		{#if actions}
			<div class="shrink-0">{@render actions()}</div>
		{/if}
	</div>
	{#if !open && summary}
		<p class="truncate pb-1 pl-[52px] text-xs text-muted-foreground">{summary}</p>
	{/if}
	<Collapsible.Content class="pt-2">
		{#if subtitle}
			<p class="mb-3 text-sm text-muted-foreground">{subtitle}</p>
		{/if}
		{@render children()}
	</Collapsible.Content>
</Collapsible.Root>
