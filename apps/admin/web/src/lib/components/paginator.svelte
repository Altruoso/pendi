<script lang="ts">
	import { Button } from '@pendi/ui/button';
	import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from '@lucide/svelte';

	let {
		page,
		pageCount,
		total,
		pageSize,
		onPage
	}: {
		page: number;
		pageCount: number;
		total: number;
		pageSize: number;
		onPage: (p: number) => void;
	} = $props();

	const from = $derived(total === 0 ? 0 : (page - 1) * pageSize + 1);
	const to = $derived(Math.min(page * pageSize, total));
</script>

<div class="flex items-center justify-between gap-2 text-sm text-muted-foreground">
	<span>{from.toLocaleString()}–{to.toLocaleString()} of {total.toLocaleString()}</span>
	<div class="flex items-center gap-1">
		<Button
			variant="outline"
			size="icon-sm"
			disabled={page <= 1}
			aria-label="First page"
			onclick={() => onPage(1)}><ChevronsLeft /></Button
		>
		<Button
			variant="outline"
			size="icon-sm"
			disabled={page <= 1}
			aria-label="Previous page"
			onclick={() => onPage(page - 1)}><ChevronLeft /></Button
		>
		<span class="px-2 tabular-nums">Page {page} / {Math.max(1, pageCount)}</span>
		<Button
			variant="outline"
			size="icon-sm"
			disabled={page >= pageCount}
			aria-label="Next page"
			onclick={() => onPage(page + 1)}><ChevronRight /></Button
		>
		<Button
			variant="outline"
			size="icon-sm"
			disabled={page >= pageCount}
			aria-label="Last page"
			onclick={() => onPage(pageCount)}><ChevronsRight /></Button
		>
	</div>
</div>
