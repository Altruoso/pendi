<script lang="ts">
	import { page } from '$app/state';
	import { ArrowLeft } from '@lucide/svelte';
	import { adminApi } from '$lib/admin-client';
	import { fmtDate } from '$lib/format';
	import type { ResourceMeta, Row } from '$lib/types';
	import ResourceExplorer from '$lib/components/resource-explorer.svelte';

	const id = $derived(page.params.id);

	let circle = $state<Row | null>(null);
	let meta = $state<ResourceMeta[]>([]);
	let error = $state<string | null>(null);
	let loading = $state(true);

	async function reload() {
		loading = true;
		error = null;
		try {
			const [c, m] = await Promise.all([
				adminApi.getRecord('circle', id),
				meta.length ? Promise.resolve(meta) : adminApi.meta()
			]);
			circle = c;
			meta = m;
		} catch (e) {
			error = (e as Error).message;
		} finally {
			loading = false;
		}
	}

	$effect(() => {
		void id;
		void reload();
	});

	const children: Array<{ table: string; title: string }> = [
		{ table: 'circle_member', title: 'Members' },
		{ table: 'hangout', title: 'Hangouts' },
		{ table: 'invite', title: 'Invites' }
	];
	const metaOf = (t: string) => meta.find((m) => m.table === t);
</script>

<div class="space-y-5">
	<a
		href="/circles"
		class="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
	>
		<ArrowLeft class="size-4" /> Circles
	</a>

	{#if loading && !circle}
		<p class="text-sm text-muted-foreground">Loading…</p>
	{:else if error}
		<p class="text-sm text-destructive">{error}</p>
	{:else if circle}
		<div class="rounded-xl bg-card p-5 ring-1 ring-border">
			<h1 class="text-xl font-semibold">
				{circle.emoji ? `${circle.emoji} ` : ''}{circle.name || 'Circle'}
			</h1>
			<div class="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
				<span
					>Owner <a class="text-primary hover:underline" href="/users/{circle.owner}"
						>{circle.owner}</a
					></span
				>
				<span>Created {fmtDate(circle.createdAt)}</span>
				<span class="font-mono">{circle.id}</span>
			</div>
		</div>

		{#each children as child (child.table)}
			{@const m = metaOf(child.table)}
			{#if m}
				<section class="space-y-2">
					<h2 class="text-sm font-semibold">{child.title}</h2>
					<ResourceExplorer
						table={m.table}
						columns={m.columns}
						caps={m.caps}
						searchable={m.searchable}
						defaultSort={m.defaultSort}
						filterField="circle"
						filterValue={id}
					/>
				</section>
			{/if}
		{/each}
	{/if}
</div>
