<script lang="ts" module>
	import type { Component } from 'svelte';

	export type SegmentedItem = {
		value: string;
		label?: string;
		/** Optional leading icon (e.g. a Lucide component). */
		icon?: Component;
		/** Accessible name when the item is icon-only. */
		ariaLabel?: string;
	};
</script>

<script lang="ts">
	import { ToggleGroup, ToggleGroupItem } from '$lib/components/ui/toggle-group/index.js';
	import { cn } from '$lib/utils.js';

	/**
	 * A single-select segmented control: all options visible in one row (Hick's Law,
	 * recognition over recall), one tap to choose, roving focus + aria owned by the
	 * underlying toggle-group. Purely presentational — `items` is a plain list, no
	 * Pendi enums baked in. Deselecting is allowed (value becomes ''), so callers
	 * that map a "middle"/absent option to `undefined` keep that behaviour; pass
	 * `allowDeselect={false}` when the field must always hold a value: tapping the
	 * selected segment keeps it AND still fires `onValueChange` with it, so a
	 * caller whose segment only approximates the stored value (a bucketed
	 * frequency, say) can normalize on that tap instead of it being a dead one.
	 */
	let {
		value = $bindable(''),
		onValueChange,
		items,
		size = 'default',
		allowDeselect = true,
		disabled = false,
		class: className,
		'aria-label': ariaLabel
	}: {
		value?: string;
		onValueChange?: (v: string) => void;
		items: SegmentedItem[];
		size?: 'sm' | 'default';
		allowDeselect?: boolean;
		disabled?: boolean;
		class?: string;
		'aria-label'?: string;
	} = $props();

	// The last committed value, so a disallowed deselect can snap back.
	let last = value;
	$effect(() => {
		last = value;
	});

	function handleChange(v: string | undefined) {
		const next = v ?? '';
		if (next === '' && !allowDeselect) {
			// Re-assert the committed value and still notify: the tap reads as
			// "yes, this one", never as a no-op.
			value = last;
			onValueChange?.(last);
			return;
		}
		onValueChange?.(next);
	}
</script>

<ToggleGroup
	type="single"
	bind:value
	onValueChange={(v) => handleChange(v as string | undefined)}
	{disabled}
	aria-label={ariaLabel}
	class={cn(
		'bg-muted/60 grid w-full auto-cols-fr grid-flow-col gap-0.5 rounded-xl p-0.5',
		className
	)}
>
	{#each items as item (item.value)}
		<ToggleGroupItem
			value={item.value}
			{size}
			aria-label={item.ariaLabel ?? item.label ?? item.value}
			class="data-[state=on]:bg-background data-[state=on]:text-foreground text-muted-foreground data-[state=on]:shadow-sm rounded-[10px] font-medium hover:bg-transparent"
		>
			{#if item.icon}
				{@const Icon = item.icon}
				<Icon />
			{/if}
			{#if item.label}
				<span class="truncate">{item.label}</span>
			{/if}
		</ToggleGroupItem>
	{/each}
</ToggleGroup>
