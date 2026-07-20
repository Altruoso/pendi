<script lang="ts">
	import { cn } from '$lib/utils.js';
	import Skeleton from './skeleton.svelte';

	// A card/section placeholder: a soft full-width block with the app's
	// rounded-xl edge. Override the height (or anything else) via `class`.
	let { class: className }: { class?: string } = $props();
</script>

<Skeleton class={cn('h-24 w-full rounded-xl', className)} />
