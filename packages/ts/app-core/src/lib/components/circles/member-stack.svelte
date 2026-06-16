<script lang="ts">
	import type { PublicUser } from '@pendi/types';
	import AvatarChip from './avatar-chip.svelte';

	let {
		members,
		max = 5,
		class: className = ''
	}: { members: PublicUser[]; max?: number; class?: string } = $props();

	const shown = $derived(members.slice(0, max));
	const extra = $derived(Math.max(0, members.length - max));
</script>

<div class="flex items-center {className}">
	{#each shown as m (m.id)}
		<div class="-ml-2 rounded-full ring-2 ring-background first:ml-0">
			<AvatarChip user={m} class="size-8" />
		</div>
	{/each}
	{#if extra}
		<div
			class="-ml-2 flex size-8 items-center justify-center rounded-full bg-muted text-xs font-medium ring-2 ring-background"
		>
			+{extra}
		</div>
	{/if}
</div>
