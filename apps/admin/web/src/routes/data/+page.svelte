<script lang="ts">
	import { onMount } from 'svelte';
	import { Badge } from '@pendi/ui/badge';
	import { adminApi } from '$lib/admin-client';
	import type { ResourceMeta } from '$lib/types';

	let meta = $state<ResourceMeta[]>([]);
	let error = $state<string | null>(null);
	let loading = $state(true);

	onMount(async () => {
		try {
			meta = await adminApi.meta();
		} catch (e) {
			error = (e as Error).message;
		} finally {
			loading = false;
		}
	});

	const groups = $derived.by(() => {
		const g: Record<string, ResourceMeta[]> = {};
		for (const m of meta) (g[m.group] ??= []).push(m);
		return Object.entries(g);
	});
</script>

<div class="space-y-5">
	<div>
		<h1 class="text-xl font-semibold">Data</h1>
		<p class="text-sm text-muted-foreground">Browse, search, and edit every table.</p>
	</div>

	{#if loading}
		<p class="text-sm text-muted-foreground">Loading…</p>
	{:else if error}
		<p class="text-sm text-destructive">{error}</p>
	{:else}
		{#each groups as [group, items] (group)}
			<section class="space-y-2">
				<h2 class="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{group}</h2>
				<div class="grid grid-cols-2 gap-2 md:grid-cols-3">
					{#each items as m (m.table)}
						<a
							href="/data/{m.table}"
							class="rounded-lg bg-card p-3 ring-1 ring-border transition-colors hover:bg-muted/40"
						>
							<p class="text-sm font-medium">{m.label}</p>
							<p class="font-mono text-xs text-muted-foreground">{m.table}</p>
							<div class="mt-1.5 flex flex-wrap gap-1">
								{#if m.caps.create}<Badge variant="secondary" class="text-[10px]">create</Badge
									>{/if}
								{#if m.caps.update}<Badge variant="secondary" class="text-[10px]">edit</Badge>{/if}
								{#if m.caps.delete}<Badge variant="secondary" class="text-[10px]">delete</Badge
									>{/if}
							</div>
						</a>
					{/each}
				</div>
			</section>
		{/each}
	{/if}
</div>
