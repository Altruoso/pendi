<script lang="ts">
	/**
	 * The capability table on a /compare page.
	 *
	 * Two renderings of the same rows: a real <table> from `sm` up, and a stack
	 * of cards below it. A three-column comparison genuinely does not fit a phone,
	 * and squeezing it produces either a horizontal scroll nobody discovers or
	 * text at a size nobody reads. The table keeps its semantics (scope, caption)
	 * so the desktop version is navigable by screen reader; the card version
	 * repeats the column name in each cell, which is what makes it readable at
	 * all without a header row.
	 *
	 * The `edge` marker is deliberately quiet. A table that shouts a win on every
	 * row reads as a sales sheet, and the rows we lose are what make the rest
	 * credible.
	 */
	import type { Row } from '$lib/content/compare';

	let { rows, rivalName }: { rows: Row[]; rivalName: string } = $props();

	const tone: Record<Row['edge'], string> = {
		pendi: 'text-primary-strong',
		even: 'text-muted-foreground',
		rival: 'text-muted-foreground'
	};
</script>

<!-- Desktop: a real table. -->
<div class="hidden overflow-x-auto sm:block">
	<table class="w-full border-collapse text-left text-sm">
		<caption class="sr-only">
			Capability comparison between Pendi and {rivalName}
		</caption>
		<thead>
			<tr class="border-b border-border">
				<th scope="col" class="w-[26%] py-3 pr-4 align-bottom font-medium">Capability</th>
				<th scope="col" class="w-[37%] py-3 pr-4 align-bottom font-medium text-primary-strong">
					Pendi
				</th>
				<th scope="col" class="w-[37%] py-3 align-bottom font-medium">{rivalName}</th>
			</tr>
		</thead>
		<tbody>
			{#each rows as r (r.capability)}
				<tr class="border-b border-border align-top">
					<th scope="row" class="py-4 pr-4 font-medium">{r.capability}</th>
					<td class="py-4 pr-4 leading-relaxed {tone[r.edge]}">{r.pendi}</td>
					<td class="py-4 leading-relaxed text-muted-foreground">{r.rival}</td>
				</tr>
			{/each}
		</tbody>
	</table>
</div>

<!-- Phone: the same rows, stacked. -->
<div class="space-y-3 sm:hidden">
	{#each rows as r (r.capability)}
		<div class="rounded-xl border border-border bg-card p-4">
			<p class="font-medium">{r.capability}</p>
			<p class="mt-3 text-sm leading-relaxed {tone[r.edge]}">
				<span class="font-medium text-foreground">Pendi:</span>
				{r.pendi}
			</p>
			<p class="mt-2 text-sm leading-relaxed text-muted-foreground">
				<span class="font-medium text-foreground">{rivalName}:</span>
				{r.rival}
			</p>
		</div>
	{/each}
</div>
