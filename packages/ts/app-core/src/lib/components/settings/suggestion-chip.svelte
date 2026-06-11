<script lang="ts">
	import { Plus, type Icon as LucideIcon } from '@lucide/svelte';

	let {
		label,
		blurb,
		icon: Icon,
		imageUrl,
		onadd
	}: {
		label: string;
		blurb?: string;
		icon?: typeof LucideIcon;
		imageUrl?: string;
		onadd: () => void;
	} = $props();
</script>

<button
	type="button"
	class="group flex w-full items-center gap-2.5 rounded-xl border p-2.5 text-left transition-colors hover:border-primary/40 hover:bg-muted/40"
	onclick={onadd}
	title="Add {label}"
>
	{#if imageUrl}
		<img src={imageUrl} alt="" class="size-9 shrink-0 rounded-md object-cover" loading="lazy" />
	{:else if Icon}
		<span class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
			<Icon class="size-4" />
		</span>
	{/if}
	<span class="min-w-0 flex-1">
		<span class="block truncate text-sm font-medium">{label}</span>
		{#if blurb}
			<span class="block truncate text-xs text-muted-foreground">{blurb}</span>
		{/if}
	</span>
	<Plus
		class="size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-primary"
	/>
</button>
