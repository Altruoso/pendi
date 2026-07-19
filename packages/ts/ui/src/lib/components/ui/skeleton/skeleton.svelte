<script lang="ts">
	import type { HTMLAttributes } from 'svelte/elements';
	import { cn, type WithElementRef } from '$lib/utils.js';

	// The loading primitive (DESIGN.md: "Loading uses skeletons shaped like
	// blocks, not spinners"). One surface color, one pulse, radius from the
	// token system; callers shape it with sizing classes.
	let {
		ref = $bindable(null),
		class: className,
		...restProps
	}: WithElementRef<HTMLAttributes<HTMLDivElement>> = $props();
</script>

<div
	bind:this={ref}
	data-slot="skeleton"
	aria-hidden="true"
	class={cn('bg-muted animate-pulse rounded-md', className)}
	{...restProps}
></div>
