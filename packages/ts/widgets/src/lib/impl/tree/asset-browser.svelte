<script lang="ts">
	// A searchable thumbnail grid of Poly Haven assets (HDRIs or textures). Picking
	// one hands its id up; the parent resolves the file URL and stores it on the
	// placement config. List + thumbnails come straight from the public CDN.
	import { listAssets, type PhAsset, type PhType } from '../../polyhaven.js';

	interface Props {
		type: PhType;
		onPick: (id: string) => void;
		/** Id currently being resolved (shows a spinner over its tile). */
		picking?: string | null;
	}
	let { type, onPick, picking = null }: Props = $props();

	let assets = $state<PhAsset[] | null>(null);
	let failed = $state(false);
	let q = $state('');

	$effect(() => {
		let cancelled = false;
		assets = null;
		failed = false;
		void listAssets(type)
			.then((a) => !cancelled && (assets = a))
			.catch(() => !cancelled && (failed = true));
		return () => {
			cancelled = true;
		};
	});

	const filtered = $derived(
		(assets ?? []).filter((a) => !q || a.name.toLowerCase().includes(q.toLowerCase())).slice(0, 60)
	);
</script>

<div class="space-y-2">
	<input
		type="search"
		bind:value={q}
		placeholder="Search Poly Haven…"
		class="w-full rounded-md border bg-background px-2 py-1 text-xs"
	/>
	{#if failed}
		<p
			class="rounded-md border border-dashed px-2 py-3 text-center text-[11px] text-muted-foreground"
		>
			Couldn't reach Poly Haven just now. Check your connection.
		</p>
	{:else if assets == null}
		<div class="grid grid-cols-4 gap-2">
			{#each [0, 1, 2, 3, 4, 5, 6, 7] as i (i)}
				<div class="aspect-square animate-pulse rounded-md bg-muted"></div>
			{/each}
		</div>
	{:else}
		<div class="grid max-h-52 grid-cols-4 gap-2 overflow-y-auto pr-1">
			{#each filtered as a (a.id)}
				<button
					type="button"
					onclick={() => onPick(a.id)}
					disabled={picking != null}
					title={a.name}
					class="group relative overflow-hidden rounded-md border transition-colors hover:border-primary disabled:opacity-60"
				>
					<img
						src={a.thumb}
						alt={a.name}
						loading="lazy"
						class="aspect-square w-full bg-muted object-cover"
					/>
					{#if picking === a.id}
						<div
							class="absolute inset-0 grid animate-pulse place-items-center bg-background/70 text-[10px]"
						>
							…
						</div>
					{/if}
				</button>
			{/each}
			{#if filtered.length === 0}
				<p class="col-span-4 py-3 text-center text-[11px] text-muted-foreground">No matches.</p>
			{/if}
		</div>
	{/if}
</div>
