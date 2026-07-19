<script lang="ts">
	import { cn } from '$lib/utils.js';
	import Skeleton from './skeleton.svelte';

	// A list-row placeholder: round avatar + two text lines, matching the app's
	// `flex items-center gap-3 rounded-xl p-3` row anatomy. Add `border` via
	// `class` when the settled row is bordered.
	let {
		avatar = true,
		class: className
	}: {
		/** Hide the leading circle for icon-less rows. */
		avatar?: boolean;
		class?: string;
	} = $props();
</script>

<div class={cn('flex items-center gap-3 rounded-xl p-3', className)} aria-hidden="true">
	{#if avatar}
		<Skeleton class="size-10 shrink-0 rounded-full" />
	{/if}
	<div class="min-w-0 flex-1 space-y-2">
		<Skeleton class="h-3.5 w-2/5" />
		<Skeleton class="h-3 w-3/5 opacity-60" />
	</div>
</div>
