<script lang="ts" module>
	import { type VariantProps, tv } from 'tailwind-variants';

	// The visual language for a single toggle button — shared by ToggleGroupItem
	// (and mirrors shadcn-svelte's `toggle` recipe so a standalone Toggle could
	// reuse it later). Selected state rides bits-ui's data-state="on".
	export const toggleVariants = tv({
		base: "focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive data-[state=on]:bg-accent data-[state=on]:text-accent-foreground inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-colors outline-none hover:bg-muted hover:text-muted-foreground focus-visible:ring-[3px] disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 [&_svg]:shrink-0",
		variants: {
			variant: {
				default: 'bg-transparent',
				outline:
					'border-input border bg-transparent shadow-xs hover:bg-accent hover:text-accent-foreground',
				// Pendi's tag-chip language: free-floating rounded pills for combinable
				// tags (nature rows), selected = soft primary tint. Owned here once so
				// no editor re-hand-rolls the selected state.
				chip: 'border-input text-muted-foreground data-[state=on]:border-primary/50 data-[state=on]:bg-primary/10 data-[state=on]:text-foreground rounded-full border bg-transparent'
			},
			size: {
				default: 'h-9 min-w-9 px-2',
				sm: 'h-8 min-w-8 px-1.5',
				lg: 'h-10 min-w-10 px-2.5'
			}
		},
		defaultVariants: {
			variant: 'default',
			size: 'default'
		}
	});

	export type ToggleVariant = VariantProps<typeof toggleVariants>['variant'];
	export type ToggleSize = VariantProps<typeof toggleVariants>['size'];
</script>

<script lang="ts">
	import { ToggleGroup as ToggleGroupPrimitive } from 'bits-ui';
	import { cn, type WithoutChildrenOrChild } from '$lib/utils.js';

	let {
		ref = $bindable(null),
		value = $bindable(),
		class: className,
		children,
		...restProps
	}: WithoutChildrenOrChild<ToggleGroupPrimitive.RootProps> & {
		children?: import('svelte').Snippet;
	} = $props();
</script>

<ToggleGroupPrimitive.Root
	bind:ref
	bind:value={value as never}
	data-slot="toggle-group"
	class={cn('flex w-fit items-center gap-1', className)}
	{...restProps}
>
	{@render children?.()}
</ToggleGroupPrimitive.Root>
