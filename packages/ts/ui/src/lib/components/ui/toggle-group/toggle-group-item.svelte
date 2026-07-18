<script lang="ts">
	import { ToggleGroup as ToggleGroupPrimitive } from 'bits-ui';
	import { cn, type WithoutChildrenOrChild } from '$lib/utils.js';
	import { toggleVariants, type ToggleVariant, type ToggleSize } from './toggle-group.svelte';

	let {
		ref = $bindable(null),
		class: className,
		variant = 'default',
		size = 'default',
		children,
		...restProps
	}: WithoutChildrenOrChild<ToggleGroupPrimitive.ItemProps> & {
		variant?: ToggleVariant;
		size?: ToggleSize;
		children?: import('svelte').Snippet;
	} = $props();
</script>

<ToggleGroupPrimitive.Item
	bind:ref
	data-slot="toggle-group-item"
	data-variant={variant}
	data-size={size}
	class={cn(toggleVariants({ variant, size }), 'min-w-0 flex-1 shrink-0', className)}
	{...restProps}
>
	{@render children?.()}
</ToggleGroupPrimitive.Item>
